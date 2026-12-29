package repository

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"resty.dev/v3"

	sessionauth "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/auth"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/config"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository/responses"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
	sdkclient "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk/client"
	"github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk/option"
)

// tokenRefreshSkew refreshes slightly before the recorded expiry so a token
// cannot lapse between the check and the request that uses it.
const tokenRefreshSkew = 30 * time.Second

var (
	resolvedOnce  sync.Once
	resolvedToken string
)

func cliCommandName() string {
	if len(os.Args) > 1 {
		return os.Args[1]
	}
	return ""
}

// applyRequestHeaders sets Content-Type, X-CLI-CMD, and the selected
// organization on bearer requests. Tests call this directly because
// config.New() is a process-wide singleton.
func applyRequestHeaders(headers http.Header, cfg config.AppConfig, cliCmd string) {
	if headers == nil {
		return
	}
	headers.Set("Content-Type", "application/json")
	if cliCmd != "" {
		headers.Set("X-CLI-CMD", cliCmd)
	}
	if orgID := strings.TrimSpace(cfg.AuthConfig.OrgID); orgID != "" {
		headers.Set("X-EnvSync-Org-Id", orgID)
	}
}

// createSDKClient initializes and returns a new SDK client with proper authentication
// and configuration for API requests.
func createSDKClient() *sdkclient.Client {
	cfg := config.New()
	apiKey, hasAPIKey := os.LookupEnv("API_KEY")
	cliCmd := cliCommandName()

	headers := http.Header{}
	applyRequestHeaders(headers, cfg, cliCmd)

	transport := http.RoundTripper(telemetry.NewInstrumentedTransport(http.DefaultTransport))
	if !(hasAPIKey && apiKey != "") {
		if token := resolveAccessToken(); token != "" {
			transport = &sessionProofTransport{base: transport, token: token}
		}
	}

	opts := []option.RequestOption{
		option.WithBaseURL(cfg.BackendURL),
		option.WithHTTPHeader(headers),
		option.WithHTTPClient(&http.Client{Transport: transport}),
	}

	if hasAPIKey && apiKey != "" {
		opts = append(opts, option.WithApiKey(apiKey))
	}

	return sdkclient.NewClient(opts...)
}

// NewAPIRoundTripper is the authenticated transport used by the SDK client.
// The local Model Proxy reuses it so forwarded calls carry DPoP or X-API-Key
// the same way list/get calls do. It never logs the token or API key.
// Session mode refreshes expired access tokens for as long as the proxy runs.
func NewAPIRoundTripper() http.RoundTripper {
	apiKey, hasAPIKey := os.LookupEnv("API_KEY")
	transport := http.RoundTripper(telemetry.NewInstrumentedTransport(http.DefaultTransport))
	if hasAPIKey && apiKey != "" {
		return &staticHeaderTransport{base: transport, name: "X-API-Key", value: apiKey}
	}
	return newSessionRoundTripper(transport, proxyAuthConfig())
}

// proxyAuthConfig re-reads session credentials from disk. config.New caches
// the first snapshot for the process, so a refresh that already ran does not
// show up there. The proxy outlives the access token and must not keep that snapshot.
func proxyAuthConfig() config.AppConfig {
	cfg := config.New()
	stored, err := config.ReadConfigFile()
	if err != nil {
		return cfg
	}
	cfg.AuthConfig = stored.AuthConfig
	return cfg
}

func newSessionRoundTripper(base http.RoundTripper, cfg config.AppConfig) http.RoundTripper {
	creds := &sessionCredentials{cfg: cfg}
	if creds.AccessToken() == "" {
		return base
	}
	return &sessionProofTransport{base: base, source: creds}
}

// sessionCredentials refreshes the access token when it is inside the skew
// window and keeps the rotated refresh token for the next request.
type sessionCredentials struct {
	mu  sync.Mutex
	cfg config.AppConfig
}

func (s *sessionCredentials) AccessToken() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	auth, token := resolveAuth(s.cfg, time.Now())
	s.cfg.AuthConfig = auth
	return token
}

type staticHeaderTransport struct {
	base        http.RoundTripper
	name, value string
}

func (t *staticHeaderTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	clone := req.Clone(req.Context())
	clone.Header = req.Header.Clone()
	clone.Header.Set(t.name, t.value)
	return t.base.RoundTrip(clone)
}

// createHTTPClient initializes and returns a new HTTP client with proper authentication
// and configuration for API requests. Used only for auth login flows.
func createHTTPClient() *resty.Client {
	apiKey, hasAPIKey := os.LookupEnv("API_KEY")
	cfg := config.New()
	cliCmd := cliCommandName()

	headers := http.Header{}
	applyRequestHeaders(headers, cfg, cliCmd)

	client := resty.New().
		SetLoggerWarnLevel(false).
		SetBaseURL(cfg.BackendURL).
		SetTransport(telemetry.NewInstrumentedTransport(http.DefaultTransport))
	for key, values := range headers {
		if len(values) > 0 {
			client.SetHeader(key, values[0])
		}
	}

	if hasAPIKey && apiKey != "" {
		client.SetHeader("X-API-Key", apiKey)
	} else if token := resolveAccessToken(); token != "" {
		client.SetTransport(&sessionProofTransport{
			base:  telemetry.NewInstrumentedTransport(http.DefaultTransport),
			token: token,
		})
	}

	return client
}

// resolveAccessToken returns the token to authenticate API requests with.
func resolveAccessToken() string {
	resolvedOnce.Do(func() {
		resolvedToken = resolveToken(config.New(), time.Now())
	})
	return resolvedToken
}

// resolveToken returns the stored access token while it is still valid
// otherwise exchanges the refresh token for a fresh pair. Refresh problems are
// reported on stderr and fall back to the stored token: the request then fails
// with the server's own auth error instead of blocking the command outright.
func resolveToken(cfg config.AppConfig, now time.Time) string {
	_, token := resolveAuth(cfg, now)
	return token
}

// resolveAuth returns the session to keep for the next call and the access
// token for this call. The session includes a rotated refresh token even when
// this call still presents the previous access token.
func resolveAuth(cfg config.AppConfig, now time.Time) (config.AuthConfig, string) {
	auth := cfg.AuthConfig

	// An empty access token means logged out — even a leftover refresh token
	// must not silently log the user back in.
	if auth.AccessToken == "" {
		return auth, ""
	}
	if !tokenExpired(auth, now) {
		return finishLiveToken(cfg, auth)
	}
	if auth.RefreshToken == "" {
		// Nothing to refresh with; keep the stored token and let the request
		// surface the expiry.
		// TODO: Suggest better logging mechanism here
		return auth, auth.AccessToken
	}

	fresh, err := refreshAuth(auth, now)
	if err != nil {
		// TODO: Suggest better logging mechanism here
		return auth, auth.AccessToken
	}

	// Store the rotated credentials before registration. A crash during the
	// registration request must not drop a refresh token the provider already rotated.
	fresh.DeviceRegistrationPending = true
	fresh.DeviceApprovalPending = false
	cfg.AuthConfig = fresh
	// A failed write leaves any previous file intact. Registration still runs
	// when the token endpoint has already returned new credentials.
	_ = cfg.WriteConfigFile()
	regErr := RegisterDeviceSession(context.Background(), cfg.BackendURL, fresh.AccessToken)
	if errors.Is(regErr, ErrDeviceApprovalPending) {
		fresh.DeviceRegistrationPending = false
		fresh.DeviceApprovalPending = true
		cfg.AuthConfig = fresh
		_ = cfg.WriteConfigFile()
		return fresh, ""
	}
	if regErr != nil && registrationRetryable(regErr) {
		// Keep the rotated refresh token. This call still uses the previous
		// access token, matching the one-shot resolver.
		return fresh, auth.AccessToken
	}
	fresh.DeviceRegistrationPending = false
	cfg.AuthConfig = fresh
	// Registration finished. A later command retries if this write failed
	// after a successful registration. A failed write leaves the previous file intact.
	_ = cfg.WriteConfigFile()
	if regErr != nil {
		return fresh, auth.AccessToken
	}
	return fresh, fresh.AccessToken
}

func finishLiveToken(cfg config.AppConfig, auth config.AuthConfig) (config.AuthConfig, string) {
	if auth.DeviceApprovalPending {
		err := RegisterDeviceSession(context.Background(), cfg.BackendURL, auth.AccessToken)
		if err != nil {
			return auth, ""
		}
		auth.DeviceApprovalPending = false
		auth.DeviceRegistrationPending = false
		cfg.AuthConfig = auth
		_ = cfg.WriteConfigFile()
		return auth, auth.AccessToken
	}
	if auth.DeviceRegistrationPending {
		err := RegisterDeviceSession(context.Background(), cfg.BackendURL, auth.AccessToken)
		if errors.Is(err, ErrDeviceApprovalPending) {
			auth.DeviceRegistrationPending = false
			auth.DeviceApprovalPending = true
			cfg.AuthConfig = auth
			_ = cfg.WriteConfigFile()
			return auth, ""
		}
		if err == nil || !registrationRetryable(err) {
			auth.DeviceRegistrationPending = false
			cfg.AuthConfig = auth
			// The outcome is decided. A later command retries only when this write failed
			// after a successful registration. A failed write leaves the previous file intact.
			_ = cfg.WriteConfigFile()
		}
	}
	return auth, auth.AccessToken
}

// tokenExpired reports whether the stored access token expires within the
// refresh skew of now. A zero expiry is unknown and counts as expired so a
// refresh token can re-establish it.
func tokenExpired(auth config.AuthConfig, now time.Time) bool {
	if auth.ExpiresAt == 0 {
		return true
	}
	return !now.Add(tokenRefreshSkew).Before(time.Unix(int64(auth.ExpiresAt), 0))
}

// refreshAuth exchanges the stored refresh token for a fresh token pair using
// the OAuth refresh grant at the recorded token endpoint.
func refreshAuth(auth config.AuthConfig, now time.Time) (config.AuthConfig, error) {
	if auth.TokenURL == "" || auth.ClientID == "" {
		return config.AuthConfig{}, errors.New("token endpoint is unknown (this login predates refresh support); run 'envsync auth login' again")
	}

	var resBody responses.LoginTokenResponse
	request := resty.New().
		SetLoggerWarnLevel(false).
		SetTransport(telemetry.NewInstrumentedTransport(http.DefaultTransport)).
		R()
	if proof, err := sessionProof("POST", auth.TokenURL, ""); err == nil {
		request.SetHeader("DPoP", proof)
	}
	res, err := request.
		SetResult(&resBody).
		SetFormData(map[string]string{
			"grant_type":    "refresh_token",
			"refresh_token": auth.RefreshToken,
			"client_id":     auth.ClientID,
		}).
		Post(auth.TokenURL)
	if err != nil {
		return config.AuthConfig{}, fmt.Errorf("failed to reach token endpoint: %w", err)
	}
	if res.StatusCode() != http.StatusOK {
		return config.AuthConfig{}, fmt.Errorf("unexpected status code while refreshing token: %d", res.StatusCode())
	}

	auth.AccessToken = resBody.AccessToken
	// Providers may rotate the refresh token; keep the old one when they don't.
	if resBody.RefreshToken != "" {
		auth.RefreshToken = resBody.RefreshToken
	}
	auth.ExpiresAt = int(now.Add(time.Duration(resBody.ExpiresIn) * time.Second).Unix())

	return auth, nil
}

func sessionProof(method, rawURL, accessToken string) (string, error) {
	path, err := sessionauth.KeyPath()
	if err != nil {
		return "", err
	}
	key, err := sessionauth.LoadOrCreateKey(path)
	if err != nil {
		return "", err
	}
	return key.Proof(method, rawURL, accessToken)
}

type accessTokenSource interface {
	AccessToken() string
}

type sessionProofTransport struct {
	base   http.RoundTripper
	token  string
	source accessTokenSource
}

func (t *sessionProofTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	token := t.token
	if t.source != nil {
		token = t.source.AccessToken()
	}
	if token == "" {
		return nil, errors.New("session expired")
	}
	proof, err := sessionProof(req.Method, req.URL.String(), token)
	if err != nil {
		return nil, err
	}
	clone := req.Clone(req.Context())
	clone.Header = req.Header.Clone()
	clone.Header.Set("Authorization", "DPoP "+token)
	clone.Header.Set("DPoP", proof)
	return t.base.RoundTrip(clone)
}
