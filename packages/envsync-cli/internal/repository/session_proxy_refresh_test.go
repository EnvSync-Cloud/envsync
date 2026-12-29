package repository

import (
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/config"
)

func TestSessionCredentialsRefreshWhileProxyRuns(t *testing.T) {
	isolateUserConfig(t)

	var mu sync.Mutex
	var refreshTokens []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oauth/token":
			if err := r.ParseForm(); err != nil {
				t.Errorf("parse form: %v", err)
			}
			mu.Lock()
			refreshTokens = append(refreshTokens, r.Form.Get("refresh_token"))
			n := len(refreshTokens)
			mu.Unlock()
			access := "refreshed-access"
			refresh := "rotated-refresh"
			if n > 1 {
				access = "refreshed-again"
				refresh = "rotated-again"
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"access_token":"` + access + `","refresh_token":"` + refresh + `","expires_in":3600,"token_type":"DPoP"}`))
		case "/api/access/cli/session":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"registered":true}`))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)

	cfg := config.AppConfig{
		BackendURL: server.URL,
		AuthConfig: config.AuthConfig{
			AccessToken:  "previous-access",
			RefreshToken: "previous-refresh",
			ExpiresAt:    int(time.Now().Add(-time.Hour).Unix()),
			ClientID:     "envsync-cli",
			TokenURL:     server.URL + "/oauth/token",
		},
	}
	creds := &sessionCredentials{cfg: cfg}
	if got := creds.AccessToken(); got != "refreshed-access" {
		t.Fatalf("first token = %q", got)
	}
	if got := creds.AccessToken(); got != "refreshed-access" {
		t.Fatalf("cached token = %q", got)
	}
	mu.Lock()
	if len(refreshTokens) != 1 || refreshTokens[0] != "previous-refresh" {
		t.Fatalf("refresh tokens = %#v", refreshTokens)
	}
	mu.Unlock()

	creds.mu.Lock()
	creds.cfg.AuthConfig.ExpiresAt = int(time.Now().Add(-time.Hour).Unix())
	creds.mu.Unlock()
	if got := creds.AccessToken(); got != "refreshed-again" {
		t.Fatalf("second token = %q", got)
	}
	mu.Lock()
	if len(refreshTokens) != 2 || refreshTokens[1] != "rotated-refresh" {
		t.Fatalf("refresh tokens = %#v", refreshTokens)
	}
	mu.Unlock()
}

func TestSessionRoundTripUsesRefreshedToken(t *testing.T) {
	isolateUserConfig(t)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oauth/token":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"access_token":"refreshed-access","refresh_token":"rotated-refresh","expires_in":3600,"token_type":"DPoP"}`))
		case "/api/access/cli/session":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"registered":true}`))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)

	var auth string
	base := roundTripFunc(func(req *http.Request) (*http.Response, error) {
		auth = req.Header.Get("Authorization")
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     make(http.Header),
			Body:       io.NopCloser(http.NoBody),
		}, nil
	})
	cfg := config.AppConfig{
		BackendURL: server.URL,
		AuthConfig: config.AuthConfig{
			AccessToken:  "previous-access",
			RefreshToken: "previous-refresh",
			ExpiresAt:    int(time.Now().Add(-time.Hour).Unix()),
			ClientID:     "envsync-cli",
			TokenURL:     server.URL + "/oauth/token",
		},
	}
	transport := newSessionRoundTripper(base, cfg)
	req := httptest.NewRequest(http.MethodPost, server.URL+"/api/ai/v1/chat/completions", nil)
	resp, err := transport.RoundTrip(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if auth != "DPoP refreshed-access" {
		t.Fatalf("authorization = %q", auth)
	}
}

func TestSessionCredentialsRefreshOnceUnderLoad(t *testing.T) {
	isolateUserConfig(t)

	var mu sync.Mutex
	var tokenCalls int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oauth/token":
			mu.Lock()
			tokenCalls++
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"access_token":"refreshed-access","refresh_token":"rotated-refresh","expires_in":3600,"token_type":"DPoP"}`))
		case "/api/access/cli/session":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"registered":true}`))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)

	creds := &sessionCredentials{cfg: config.AppConfig{
		BackendURL: server.URL,
		AuthConfig: config.AuthConfig{
			AccessToken:  "previous-access",
			RefreshToken: "previous-refresh",
			ExpiresAt:    int(time.Now().Add(-time.Hour).Unix()),
			ClientID:     "envsync-cli",
			TokenURL:     server.URL + "/oauth/token",
		},
	}}
	start := make(chan struct{})
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			if got := creds.AccessToken(); got != "refreshed-access" {
				t.Errorf("token = %q", got)
			}
		}()
	}
	close(start)
	wg.Wait()
	if tokenCalls != 1 {
		t.Fatalf("token refreshes = %d", tokenCalls)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}
