package broker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	sessionauth "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/auth"
)

type InjectResult struct {
	Matched      bool              `json:"matched"`
	MITM         bool              `json:"mitm"`
	PendingAuth  bool              `json:"pending_auth"`
	NeedsReauth  bool              `json:"needs_reauth"`
	AuthorizeURL string            `json:"authorize_url"`
	Integration  string            `json:"integration"`
	Headers      map[string]string `json:"headers"`
	Query        map[string]string `json:"query"`
	// InjectedQueryKeys names the query keys the API injected. The rest of
	// Query is the request's own query echoed back and must never be cached.
	// Empty means the API predates the list.
	InjectedQueryKeys []string `json:"injected_query_keys"`
}

type StepUpError struct {
	AuthorizeURL string
	State        string
	DeviceCode   string
	UserCode     string
	Interval     int
	ExpiresIn    int
	ClientID     string
	TokenURL     string
}

func (e *StepUpError) Error() string {
	return "step-up authentication is required"
}

func (e *StepUpError) deviceFlow() bool {
	return e != nil && e.DeviceCode != "" && e.State != "" && e.ClientID != "" && e.TokenURL != ""
}

// incompleteDeviceFlow is a challenge that names some device-code fields but
// not all of them. Polling OpenBrokerSession again would mint a new grant.
func (e *StepUpError) incompleteDeviceFlow() bool {
	if e == nil || e.deviceFlow() {
		return false
	}
	return e.DeviceCode != "" || e.State != "" || e.ClientID != "" || e.TokenURL != ""
}

// statusError is an API failure that is not a step-up challenge.
// Code is the API's machine-auth code when the body carried one.
type statusError struct {
	Path   string
	Status int
	Code   string
}

func (e *statusError) Error() string {
	return fmt.Sprintf("access tree %s returned %d", e.Path, e.Status)
}

func isBrokerSessionExpired(err error) bool {
	var status *statusError
	return errors.As(err, &status) && status.Status == http.StatusUnauthorized && status.Code == "MACHINE_TOKEN_EXPIRED"
}

type skipBrokerRefreshKey struct{}

func brokerRefreshSkipped(ctx context.Context) bool {
	skipped, _ := ctx.Value(skipBrokerRefreshKey{}).(bool)
	return skipped
}

type Client struct {
	BaseURL string
	Token   string
	HTTP    *http.Client
	// refresh reopens the broker session after MACHINE_TOKEN_EXPIRED.
	// The failed request is retried once. Nil disables refresh.
	refresh func(ctx context.Context) error
	// dpopProof signs the device-code token request. Nil uses the saved CLI key
	// and does not create one.
	dpopProof func(method, rawURL, accessToken string) (string, error)
}

func (c *Client) httpClient() *http.Client {
	if c.HTTP != nil {
		return c.HTTP
	}
	return http.DefaultClient
}

// authorize attaches the device proof when this login already has a DPoP key.
// A missing key stays on Bearer so tests and older sessions keep their path.
// The key is not created here: a new key would not match the token's cnf.jkt.
func (c *Client) authorize(req *http.Request) error {
	token := c.Token
	path, err := sessionauth.KeyPath()
	if err != nil {
		return err
	}
	if _, statErr := os.Stat(path); statErr != nil {
		req.Header.Set("Authorization", "Bearer "+token)
		return nil
	}
	key, err := sessionauth.LoadOrCreateKey(path)
	if err != nil {
		return err
	}
	proof, err := key.Proof(req.Method, req.URL.String(), token)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "DPoP "+token)
	req.Header.Set("DPoP", proof)
	return nil
}

func (c *Client) do(ctx context.Context, method, path string, body any, out any) error {
	err := c.roundTrip(ctx, method, path, body, out)
	if err == nil || c.refresh == nil || brokerRefreshSkipped(ctx) || !isBrokerSessionExpired(err) {
		return err
	}
	if refreshErr := c.refresh(ctx); refreshErr != nil {
		return refreshErr
	}
	// One retry. A session that is still expired is returned as-is.
	return c.roundTrip(context.WithValue(ctx, skipBrokerRefreshKey{}, true), method, path, body, out)
}

func (c *Client) roundTrip(ctx context.Context, method, path string, body any, out any) error {
	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(c.BaseURL, "/")+path, reader)
	if err != nil {
		return err
	}
	if err := c.authorize(req); err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.httpClient().Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return err
	}
	if res.StatusCode >= 300 {
		var envelope struct {
			Code         string  `json:"code"`
			AuthorizeURL string  `json:"authorize_url"`
			State        string  `json:"state"`
			DeviceCode   string  `json:"device_code"`
			UserCode     string  `json:"user_code"`
			Interval     float64 `json:"interval"`
			ExpiresIn    float64 `json:"expires_in"`
			ClientID     string  `json:"client_id"`
			TokenURL     string  `json:"token_url"`
		}
		_ = json.Unmarshal(raw, &envelope)
		if res.StatusCode == http.StatusForbidden && envelope.Code == "STEP_UP_REQUIRED" {
			return &StepUpError{
				AuthorizeURL: envelope.AuthorizeURL,
				State:        envelope.State,
				DeviceCode:   envelope.DeviceCode,
				UserCode:     envelope.UserCode,
				Interval:     int(envelope.Interval),
				ExpiresIn:    int(envelope.ExpiresIn),
				ClientID:     envelope.ClientID,
				TokenURL:     envelope.TokenURL,
			}
		}
		return &statusError{Path: path, Status: res.StatusCode, Code: envelope.Code}
	}
	if out == nil || len(raw) == 0 {
		return nil
	}
	return json.Unmarshal(raw, out)
}

type treeView struct {
	Integrations []struct {
		ID     string `json:"id"`
		Name   string `json:"name"`
		Status string `json:"status"`
	} `json:"integrations"`
}

func (c *Client) Tree(ctx context.Context, name string) (treeView, error) {
	var tree treeView
	err := c.do(ctx, http.MethodGet, "/api/token_vault/access/"+url.PathEscape(name), nil, &tree)
	return tree, err
}

type AccessEnv struct {
	Env map[string]string `json:"env"`
	Mcp []McpConnector    `json:"mcp"`
}

func (c *Client) Env(ctx context.Context, name string) (AccessEnv, error) {
	var body AccessEnv
	err := c.do(ctx, http.MethodPost, "/api/token_vault/access/"+url.PathEscape(name)+"/env", map[string]any{}, &body)
	if body.Env == nil {
		body.Env = map[string]string{}
	}
	return body, err
}

func (c *Client) Inject(ctx context.Context, name, host, path string, query map[string]string) (InjectResult, error) {
	var result InjectResult
	err := c.do(ctx, http.MethodPost, "/api/token_vault/access/"+url.PathEscape(name)+"/inject", map[string]any{
		"host":  host,
		"path":  path,
		"query": query,
	}, &result)
	return result, err
}

type BrokerSession struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	ExpiresAt string `json:"expires_at"`
}

func (c *Client) OpenBrokerSession(ctx context.Context, access string) (BrokerSession, error) {
	// Opening a session must not refresh, or an expired open would call itself.
	ctx = context.WithValue(ctx, skipBrokerRefreshKey{}, true)
	var session BrokerSession
	err := c.do(ctx, http.MethodPost, "/api/machine_vault/broker-sessions", map[string]any{"access": access}, &session)
	return session, err
}

func (c *Client) completeCliStepUp(ctx context.Context, step *StepUpError, accessToken string) error {
	return c.do(ctx, http.MethodPost, "/api/machine_vault/step-up/cli", map[string]any{
		"state":        step.State,
		"device_code":  step.DeviceCode,
		"access_token": accessToken,
	}, nil)
}

// deviceTokenAllowsHTTP reports whether an http device-code token endpoint is
// a local development host. Remote issuers must be https: the CLI posts the
// device code and receives the access token on this URL.
func deviceTokenAllowsHTTP(host string) bool {
	host = strings.TrimSpace(strings.ToLower(host))
	host = strings.Trim(host, "[]")
	host = strings.TrimRight(host, ".")
	switch host {
	case "localhost", "127.0.0.1", "::1":
		return true
	default:
		return false
	}
}

// allowDeviceTokenURL accepts the device-code token endpoint.
// The CLI posts the device code here; it does not open the URL. http is
// allowed only for an explicit loopback host (localhost, 127.0.0.1, ::1),
// and only when that host is the API this process is already calling.
// Link-local and metadata hosts are rejected. The path is only /oauth/token.
func (c *Client) allowDeviceTokenURL(raw string) error {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Host == "" || parsed.User != nil {
		return fmt.Errorf("step-up token endpoint is not a safe URL")
	}
	if parsed.Scheme != "https" && parsed.Scheme != "http" {
		return fmt.Errorf("step-up token endpoint is not a safe URL")
	}
	if parsed.Scheme == "http" && !deviceTokenAllowsHTTP(parsed.Hostname()) {
		return fmt.Errorf("step-up token endpoint is not a safe URL")
	}
	if parsed.Path != "/oauth/token" {
		return fmt.Errorf("step-up token endpoint is not a safe URL")
	}
	base, baseErr := url.Parse(c.BaseURL)
	sameAPI := baseErr == nil && base.Host != "" && strings.EqualFold(base.Host, parsed.Host) && base.Scheme == parsed.Scheme
	if sameAPI {
		return nil
	}
	if isUnsafeLoginHost(parsed.Hostname()) {
		return fmt.Errorf("step-up token endpoint is not a safe URL")
	}
	return nil
}

func (c *Client) deviceProof(method, rawURL, accessToken string) (string, error) {
	if c.dpopProof != nil {
		return c.dpopProof(method, rawURL, accessToken)
	}
	path, err := sessionauth.KeyPath()
	if err != nil {
		return "", err
	}
	if _, statErr := os.Stat(path); statErr != nil {
		return "", fmt.Errorf("a device key is required to finish step-up")
	}
	key, err := sessionauth.LoadOrCreateKey(path)
	if err != nil {
		return "", err
	}
	return key.Proof(method, rawURL, accessToken)
}

func (c *Client) tokenHTTP() *http.Client {
	base := c.httpClient()
	clone := *base
	// The device code must not follow a redirect onto another host.
	clone.CheckRedirect = func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}
	return &clone
}

// redeemDeviceCode polls the token endpoint until the user finishes step-up
// or ctx ends. The DPoP proof is what binds the resulting access token to the
// CLI key that started the challenge.
func (c *Client) redeemDeviceCode(ctx context.Context, step *StepUpError, wait time.Duration) (string, error) {
	if err := c.allowDeviceTokenURL(step.TokenURL); err != nil {
		return "", err
	}
	if wait <= 0 {
		wait = 5 * time.Second
	}
	for {
		token, retry, err := c.deviceTokenOnce(ctx, step)
		if err != nil {
			return "", err
		}
		if !retry {
			return token, nil
		}
		timer := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return "", ctx.Err()
		case <-timer.C:
		}
	}
}

func (c *Client) deviceTokenOnce(ctx context.Context, step *StepUpError) (string, bool, error) {
	form := url.Values{}
	form.Set("grant_type", "urn:ietf:params:oauth:grant-type:device_code")
	form.Set("device_code", step.DeviceCode)
	form.Set("client_id", step.ClientID)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, step.TokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return "", false, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	proof, err := c.deviceProof(http.MethodPost, step.TokenURL, "")
	if err != nil {
		return "", false, err
	}
	if proof != "" {
		req.Header.Set("DPoP", proof)
	}
	res, err := c.tokenHTTP().Do(req)
	if err != nil {
		return "", false, err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return "", false, err
	}
	return devicePollAction(res.StatusCode, raw)
}

func devicePollAction(status int, raw []byte) (string, bool, error) {
	var body struct {
		Error       string `json:"error"`
		AccessToken string `json:"access_token"`
	}
	_ = json.Unmarshal(raw, &body)
	if status == http.StatusOK && body.AccessToken != "" {
		return body.AccessToken, false, nil
	}
	switch body.Error {
	case "authorization_pending", "slow_down":
		return "", true, nil
	case "access_denied":
		return "", false, fmt.Errorf("step-up was denied")
	case "expired_token", "invalid_grant", "invalid_request", "invalid_client", "unauthorized_client":
		return "", false, fmt.Errorf("step-up was not completed")
	}
	if status >= 500 || status == http.StatusTooManyRequests {
		return "", true, nil
	}
	return "", false, fmt.Errorf("step-up was not completed")
}

func (c *Client) OAuthStart(ctx context.Context, name, integrationID, redirectURI string) (string, error) {
	var body struct {
		AuthorizeURL string `json:"authorize_url"`
	}
	path := "/api/token_vault/access/" + url.PathEscape(name) + "/oauth/" + url.PathEscape(integrationID) + "/start"
	if redirectURI != "" {
		path += "?" + url.Values{"redirect_uri": {redirectURI}}.Encode()
	}
	err := c.do(ctx, http.MethodGet, path, nil, &body)
	return body.AuthorizeURL, err
}

func (c *Client) OAuthCallback(ctx context.Context, name, integrationID, code, state, redirectURI string) error {
	return c.do(ctx, http.MethodPost, "/api/token_vault/access/"+url.PathEscape(name)+"/oauth/"+url.PathEscape(integrationID)+"/callback", map[string]any{
		"code":         code,
		"state":        state,
		"redirect_uri": redirectURI,
	}, &struct {
		Status string `json:"status"`
	}{})
}
