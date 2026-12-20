package broker

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"

	sessionauth "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/auth"
)

type InjectResult struct {
	Matched      bool              `json:"matched"`
	MITM         bool              `json:"mitm"`
	PendingAuth  bool              `json:"pending_auth"`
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
}

func (e *StepUpError) Error() string {
	return "step-up authentication is required"
}

type Client struct {
	BaseURL string
	Token   string
	HTTP    *http.Client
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
	if res.StatusCode == http.StatusForbidden {
		var step struct {
			Code         string `json:"code"`
			AuthorizeURL string `json:"authorize_url"`
		}
		_ = json.Unmarshal(raw, &step)
		if step.Code == "STEP_UP_REQUIRED" {
			return &StepUpError{AuthorizeURL: step.AuthorizeURL}
		}
	}
	if res.StatusCode >= 300 {
		return fmt.Errorf("access tree %s returned %d", path, res.StatusCode)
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

func (c *Client) Env(ctx context.Context, name string) (map[string]string, error) {
	var body struct {
		Env map[string]string `json:"env"`
	}
	err := c.do(ctx, http.MethodPost, "/api/token_vault/access/"+url.PathEscape(name)+"/env", map[string]any{}, &body)
	return body.Env, err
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
	var session BrokerSession
	err := c.do(ctx, http.MethodPost, "/api/machine_vault/broker-sessions", map[string]any{"access": access}, &session)
	return session, err
}

func (c *Client) OAuthStart(ctx context.Context, name, integrationID string) (string, error) {
	var body struct {
		AuthorizeURL string `json:"authorize_url"`
	}
	err := c.do(ctx, http.MethodGet, "/api/token_vault/access/"+url.PathEscape(name)+"/oauth/"+url.PathEscape(integrationID)+"/start", nil, &body)
	return body.AuthorizeURL, err
}
