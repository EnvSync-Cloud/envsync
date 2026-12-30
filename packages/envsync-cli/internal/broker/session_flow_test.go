package broker

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestChildEnvOmitsSecretsInProxyMode(t *testing.T) {
	secrets := map[string]string{
		"API_TOKEN":    "dev157-child-secret",
		"DATABASE_URL": "postgres://shop:mango",
	}
	base := []string{
		"PATH=/usr/bin",
		"API_TOKEN=from-parent",
		"UNRELATED=keep-me",
		"ENVSYNC_ACCESS_TOKEN=session-token",
		"ENVSYNC_MCP_CONFIG=/tmp/old.json",
		"HTTP_PROXY=http://old-proxy",
	}

	proxied := strings.Join(ChildEnv(
		envWithoutNames(base, secrets),
		map[string]string{},
		"http://127.0.0.1:4317",
		"/tmp/broker-ca.pem",
		"/tmp/session-mcp.json",
	), "\n")
	for _, banned := range []string{
		"API_TOKEN",
		"DATABASE_URL",
		"dev157-child-secret",
		"postgres://shop:mango",
		"from-parent",
		"session-token",
		"http://old-proxy",
		"/tmp/old.json",
	} {
		if strings.Contains(proxied, banned) {
			t.Fatalf("proxy ChildEnv contains %q:\n%s", banned, proxied)
		}
	}
	for _, need := range []string{
		"PATH=/usr/bin",
		"UNRELATED=keep-me",
		"HTTP_PROXY=http://127.0.0.1:4317",
		"HTTPS_PROXY=http://127.0.0.1:4317",
		"ALL_PROXY=http://127.0.0.1:4317",
		"NO_PROXY=127.0.0.1,localhost,::1",
		"http_proxy=http://127.0.0.1:4317",
		"https_proxy=http://127.0.0.1:4317",
		"all_proxy=http://127.0.0.1:4317",
		"no_proxy=127.0.0.1,localhost,::1",
		"SSL_CERT_FILE=/tmp/broker-ca.pem",
		"NODE_EXTRA_CA_CERTS=/tmp/broker-ca.pem",
		"REQUESTS_CA_BUNDLE=/tmp/broker-ca.pem",
		"ENVSYNC_MCP_CONFIG=/tmp/session-mcp.json",
	} {
		if !strings.Contains(proxied, need) {
			t.Fatalf("proxy ChildEnv missing %q:\n%s", need, proxied)
		}
	}

	// A caller that still hands ChildEnv the secret map must not leak it
	// once the proxy URL is set.
	forced := strings.Join(ChildEnv(base, secrets, "http://127.0.0.1:4317", "/tmp/broker-ca.pem", "/tmp/session-mcp.json"), "\n")
	for _, banned := range []string{"dev157-child-secret", "postgres://shop:mango", "from-parent", "API_TOKEN=", "DATABASE_URL="} {
		if strings.Contains(forced, banned) {
			t.Fatalf("proxy ChildEnv kept %q:\n%s", banned, forced)
		}
	}
	if !strings.Contains(forced, "ENVSYNC_MCP_CONFIG=/tmp/session-mcp.json") || !strings.Contains(forced, "SSL_CERT_FILE=/tmp/broker-ca.pem") {
		t.Fatalf("proxy ChildEnv dropped MCP config or the CA bundle:\n%s", forced)
	}

	direct := strings.Join(ChildEnv(base, secrets, "", "", "/tmp/session-mcp.json"), "\n")
	for _, need := range []string{
		"API_TOKEN=dev157-child-secret",
		"DATABASE_URL=postgres://shop:mango",
		"UNRELATED=keep-me",
		"PATH=/usr/bin",
		"ENVSYNC_MCP_CONFIG=/tmp/session-mcp.json",
		"HTTP_PROXY=http://old-proxy",
	} {
		if !strings.Contains(direct, need) {
			t.Fatalf("non-proxy ChildEnv missing %q:\n%s", need, direct)
		}
	}
	for _, banned := range []string{"from-parent", "session-token", "/tmp/old.json", "SSL_CERT_FILE=", "HTTPS_PROXY="} {
		if strings.Contains(direct, banned) {
			t.Fatalf("non-proxy ChildEnv changed %q:\n%s", banned, direct)
		}
	}
}

func TestExpiredBrokerSessionRefreshesOnce(t *testing.T) {
	injects := 0
	opens := 0
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/broker-sessions"):
			opens++
			_, _ = w.Write([]byte(`{"id":"agent-1","name":"CLI","expires_at":"2026-12-21T00:15:00Z"}`))
		case strings.HasSuffix(r.URL.Path, "/inject"):
			injects++
			if injects == 1 {
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"code":"MACHINE_TOKEN_EXPIRED","error":"expired"}`))
				return
			}
			_, _ = w.Write([]byte(`{"matched":true}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer api.Close()

	var stderr strings.Builder
	session := Session{Access: "research-tooling", BaseURL: api.URL, Token: "session-token", Stderr: &stderr}
	result, err := session.client().Inject(context.Background(), "research-tooling", "api.example", "/v1", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result.Matched {
		t.Fatal("refreshed inject did not succeed")
	}
	if injects != 2 || opens != 1 {
		t.Fatalf("injects=%d opens=%d, want injects=2 opens=1", injects, opens)
	}
}

func TestBrokerRefreshSkipsRevokedAndDenied(t *testing.T) {
	cases := []struct {
		name   string
		status int
		code   string
	}{
		{name: "revoked", status: http.StatusUnauthorized, code: "MACHINE_IDENTITY_REVOKED"},
		{name: "policy", status: http.StatusForbidden, code: "MACHINE_POLICY_DENIED"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			injects := 0
			opens := 0
			api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch {
				case strings.HasSuffix(r.URL.Path, "/broker-sessions"):
					opens++
					w.WriteHeader(http.StatusOK)
				case strings.HasSuffix(r.URL.Path, "/inject"):
					injects++
					w.WriteHeader(tc.status)
					_, _ = w.Write([]byte(`{"code":"` + tc.code + `"}`))
				default:
					http.NotFound(w, r)
				}
			}))
			defer api.Close()

			var stderr strings.Builder
			session := Session{Access: "research-tooling", BaseURL: api.URL, Token: "session-token", Stderr: &stderr}
			_, err := session.client().Inject(context.Background(), "research-tooling", "api.example", "/v1", nil)
			if err == nil || !strings.Contains(err.Error(), "returned") {
				t.Fatalf("error = %v", err)
			}
			var status *statusError
			if !errors.As(err, &status) || status.Status != tc.status || status.Code != tc.code {
				t.Fatalf("error = %#v", err)
			}
			if injects != 1 || opens != 0 {
				t.Fatalf("injects=%d opens=%d, want injects=1 opens=0", injects, opens)
			}
		})
	}
}

func TestBrokerRefreshDoesNotLoop(t *testing.T) {
	t.Run("retry stays expired", func(t *testing.T) {
		injects := 0
		opens := 0
		api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch {
			case strings.HasSuffix(r.URL.Path, "/broker-sessions"):
				opens++
				if opens > 1 {
					t.Errorf("reopen looped")
				}
				_, _ = w.Write([]byte(`{"id":"agent-1","name":"CLI","expires_at":"2026-12-21T00:15:00Z"}`))
			case strings.HasSuffix(r.URL.Path, "/inject"):
				injects++
				if injects > 2 {
					t.Errorf("inject looped")
				}
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"code":"MACHINE_TOKEN_EXPIRED"}`))
			default:
				http.NotFound(w, r)
			}
		}))
		defer api.Close()

		var stderr strings.Builder
		session := Session{Access: "research-tooling", BaseURL: api.URL, Token: "session-token", Stderr: &stderr}
		_, err := session.client().Inject(context.Background(), "research-tooling", "api.example", "/v1", nil)
		if err == nil || !strings.Contains(err.Error(), "returned 401") {
			t.Fatalf("error = %v", err)
		}
		if injects != 2 || opens != 1 {
			t.Fatalf("injects=%d opens=%d, want injects=2 opens=1", injects, opens)
		}
	})

	t.Run("reopen itself is expired", func(t *testing.T) {
		injects := 0
		opens := 0
		api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch {
			case strings.HasSuffix(r.URL.Path, "/broker-sessions"):
				opens++
				if opens > 2 {
					t.Errorf("reopen looped")
					w.WriteHeader(http.StatusInternalServerError)
					return
				}
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"code":"MACHINE_TOKEN_EXPIRED"}`))
			case strings.HasSuffix(r.URL.Path, "/inject"):
				injects++
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"code":"MACHINE_TOKEN_EXPIRED"}`))
			default:
				http.NotFound(w, r)
			}
		}))
		defer api.Close()

		var stderr strings.Builder
		session := Session{Access: "research-tooling", BaseURL: api.URL, Token: "session-token", Stderr: &stderr}
		_, err := session.client().Inject(context.Background(), "research-tooling", "api.example", "/v1", nil)
		if err == nil || !strings.Contains(err.Error(), "returned 401") {
			t.Fatalf("error = %v", err)
		}
		if injects != 1 || opens != 1 {
			t.Fatalf("injects=%d opens=%d, want injects=1 opens=1", injects, opens)
		}
	})

	t.Run("reopen fails", func(t *testing.T) {
		injects := 0
		opens := 0
		api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch {
			case strings.HasSuffix(r.URL.Path, "/broker-sessions"):
				opens++
				w.WriteHeader(http.StatusInternalServerError)
			case strings.HasSuffix(r.URL.Path, "/inject"):
				injects++
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"code":"MACHINE_TOKEN_EXPIRED"}`))
			default:
				http.NotFound(w, r)
			}
		}))
		defer api.Close()

		var stderr strings.Builder
		session := Session{Access: "research-tooling", BaseURL: api.URL, Token: "session-token", Stderr: &stderr}
		_, err := session.client().Inject(context.Background(), "research-tooling", "api.example", "/v1", nil)
		if err == nil || !strings.Contains(err.Error(), "returned 500") {
			t.Fatalf("error = %v", err)
		}
		if injects != 1 || opens != 1 {
			t.Fatalf("injects=%d opens=%d, want injects=1 opens=1", injects, opens)
		}
	})
}

func TestBrokerCliDeviceStepUpCompletesOnce(t *testing.T) {
	const (
		deviceCode  = "device-secret-code"
		accessToken = "step-up-access-token"
		userCode    = "ABCD-EFGH"
	)
	opens := 0
	brokerCalls := 0
	tokenCalls := 0
	completes := 0
	var completeBody map[string]string
	var proofAccess string
	var api *httptest.Server
	api = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/broker-sessions"):
			brokerCalls++
			if brokerCalls == 1 {
				w.WriteHeader(http.StatusForbidden)
				raw, err := json.Marshal(map[string]any{
					"code":          "STEP_UP_REQUIRED",
					"authorize_url": "https://accounts.example/device?secret=step-secret",
					"state":         "su_state",
					"device_code":   deviceCode,
					"user_code":     userCode,
					"interval":      5,
					"expires_in":    600,
					"client_id":     "envsync-cli",
					"token_url":     api.URL + "/oauth/token",
				})
				if err != nil {
					t.Errorf("marshal challenge: %v", err)
					return
				}
				_, _ = w.Write(raw)
				return
			}
			_, _ = w.Write([]byte(`{"id":"agent-1","name":"CLI","expires_at":"2026-12-21T00:15:00Z"}`))
		case r.URL.Path == "/oauth/token":
			tokenCalls++
			if got := r.Header.Get("DPoP"); got != "device-proof" {
				t.Errorf("DPoP = %q", got)
			}
			raw, err := io.ReadAll(r.Body)
			if err != nil {
				t.Errorf("read token body: %v", err)
				return
			}
			values, err := url.ParseQuery(string(raw))
			if err != nil {
				t.Errorf("parse token body: %v", err)
				return
			}
			if values.Get("grant_type") != "urn:ietf:params:oauth:grant-type:device_code" ||
				values.Get("device_code") != deviceCode ||
				values.Get("client_id") != "envsync-cli" {
				t.Errorf("token form = %v", values)
			}
			if tokenCalls == 1 {
				w.WriteHeader(http.StatusBadRequest)
				_, _ = w.Write([]byte(`{"error":"authorization_pending"}`))
				return
			}
			_, _ = w.Write([]byte(`{"access_token":"` + accessToken + `","token_type":"DPoP"}`))
		case strings.HasSuffix(r.URL.Path, "/step-up/cli"):
			completes++
			raw, err := io.ReadAll(r.Body)
			if err != nil {
				t.Errorf("read complete body: %v", err)
				return
			}
			if err := json.Unmarshal(raw, &completeBody); err != nil {
				t.Errorf("complete body: %v", err)
				return
			}
			_, _ = w.Write([]byte(`{"elevated_until":"2026-12-21T00:05:00Z"}`))
		case strings.HasSuffix(r.URL.Path, "/env"):
			_, _ = w.Write([]byte(`{"env":{}}`))
		default:
			_, _ = w.Write([]byte(`{"integrations":[]}`))
		}
	}))
	defer api.Close()

	var stderr strings.Builder
	session := Session{
		Access:   "research-tooling",
		Argv:     []string{"/bin/sh", "-c", "true"},
		BaseURL:  api.URL,
		Token:    "session-token",
		Stdout:   io.Discard,
		Stderr:   &stderr,
		pollWait: time.Millisecond,
		openLink: func(link string) error {
			opens++
			if !strings.Contains(link, "step-secret") {
				t.Fatal("step-up link was not opened")
			}
			return nil
		},
		dpopProof: func(method, rawURL, access string) (string, error) {
			if method != http.MethodPost || !strings.HasSuffix(rawURL, "/oauth/token") {
				t.Errorf("proof target %s %s", method, rawURL)
			}
			proofAccess = access
			return "device-proof", nil
		},
	}
	if err := session.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if opens != 1 || brokerCalls != 2 || tokenCalls != 2 || completes != 1 {
		t.Fatalf("opens=%d broker=%d token=%d complete=%d", opens, brokerCalls, tokenCalls, completes)
	}
	if proofAccess != "" {
		t.Fatalf("device proof was bound to %q", proofAccess)
	}
	if completeBody["state"] != "su_state" || completeBody["device_code"] != deviceCode || completeBody["access_token"] != accessToken {
		t.Fatalf("complete body = %#v", completeBody)
	}
	out := stderr.String()
	if strings.Count(out, "step-up required: accounts.example") != 1 || strings.Count(out, "step-up code: "+userCode) != 1 {
		t.Fatalf("step-up log = %q", out)
	}
	for _, leaked := range []string{deviceCode, accessToken, "step-secret", "device-proof"} {
		if strings.Contains(out, leaked) {
			t.Fatalf("log leaked %q: %q", leaked, out)
		}
	}
}

func TestBrokerSetupDeadlineCancelsTheOpenRequest(t *testing.T) {
	started := time.Now()
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/broker-sessions") {
			_, _ = w.Write([]byte(`{"integrations":[]}`))
			return
		}
		select {
		case <-r.Context().Done():
		case <-time.After(3 * time.Second):
		}
		w.WriteHeader(http.StatusGatewayTimeout)
	}))
	defer api.Close()

	var stderr strings.Builder
	session := Session{
		Access:     "research-tooling",
		Argv:       []string{"/bin/sh", "-c", "true"},
		BaseURL:    api.URL,
		Token:      "session-token",
		Stdout:     io.Discard,
		Stderr:     &stderr,
		setupLimit: 150 * time.Millisecond,
	}
	err := session.Start(context.Background())
	if time.Since(started) > 5*time.Second {
		t.Fatalf("setup deadline took %s", time.Since(started))
	}
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("error = %v, want deadline exceeded", err)
	}
}

func TestBrokerSetupDeadlineAfterStepUp(t *testing.T) {
	started := time.Now()
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/broker-sessions") {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"code":"STEP_UP_REQUIRED","authorize_url":"https://accounts.example/oauth/authorize?state=step-secret"}`))
			return
		}
		_, _ = w.Write([]byte(`{"integrations":[]}`))
	}))
	defer api.Close()

	var stderr strings.Builder
	session := Session{
		Access:     "research-tooling",
		BaseURL:    api.URL,
		Token:      "session-token",
		Stderr:     &stderr,
		pollWait:   30 * time.Millisecond,
		setupLimit: 150 * time.Millisecond,
		openLink:   func(string) error { return nil },
	}
	err := session.openBrokerAgent(context.Background(), session.client())
	if time.Since(started) > 2*time.Second {
		t.Fatalf("setup deadline took %s", time.Since(started))
	}
	if err == nil || err.Error() != "step-up was not completed" {
		t.Fatalf("error = %v", err)
	}
	if strings.Contains(stderr.String(), "step-secret") {
		t.Fatalf("log included the authorize query: %s", stderr.String())
	}
}

func TestBrokerSetupParentCancel(t *testing.T) {
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer api.Close()

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	var stderr strings.Builder
	session := Session{
		Access:     "research-tooling",
		BaseURL:    api.URL,
		Token:      "session-token",
		Stderr:     &stderr,
		setupLimit: time.Minute,
	}
	err := session.openBrokerAgent(ctx, session.client())
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("error = %v, want context.Canceled", err)
	}
}

func TestDeviceTokenURLPolicy(t *testing.T) {
	remote := &Client{BaseURL: "https://api.envsync.example"}
	for _, raw := range []string{
		"https://accounts.example/oauth/token",
		"https://auth.lvh.me:8443/oauth/token",
	} {
		if err := remote.allowDeviceTokenURL(raw); err != nil {
			t.Fatalf("rejected %s: %v", raw, err)
		}
	}
	for _, raw := range []string{
		"http://auth.lvh.me:8080/oauth/token",
		"http://accounts.example/oauth/token",
		"http://169.254.169.254/latest/meta-data",
		"http://127.0.0.1:1/oauth/token",
		"http://metadata.google.internal/computeMetadata/v1/",
		"javascript:alert(1)",
		"https://user:pass@accounts.example/oauth/token",
		"https://accounts.example/steal",
	} {
		if err := remote.allowDeviceTokenURL(raw); err == nil {
			t.Fatalf("accepted %s", raw)
		}
	}
	local := &Client{BaseURL: "http://127.0.0.1:9"}
	if err := local.allowDeviceTokenURL("http://127.0.0.1:9/oauth/token"); err != nil {
		t.Fatal(err)
	}
	if err := local.allowDeviceTokenURL("http://127.0.0.1:10/oauth/token"); err == nil {
		t.Fatal("loopback token URL on another port was accepted")
	}
}

func TestDeviceTokenURLRequiresHTTPSOffLoopback(t *testing.T) {
	remote := &Client{BaseURL: "https://api.envsync.example"}
	if err := remote.allowDeviceTokenURL("https://accounts.example/oauth/token"); err != nil {
		t.Fatalf("https token endpoint rejected: %v", err)
	}
	for _, raw := range []string{
		"http://accounts.example/oauth/token",
		"http://auth.lvh.me:8080/oauth/token",
		"http://issuer.example/oauth/token",
	} {
		if err := remote.allowDeviceTokenURL(raw); err == nil {
			t.Fatalf("accepted cleartext remote endpoint %s", raw)
		}
	}
	plain := &Client{BaseURL: "http://issuer.example"}
	if err := plain.allowDeviceTokenURL("http://issuer.example/oauth/token"); err == nil {
		t.Fatal("accepted a non-loopback http token endpoint")
	}
	for _, base := range []string{"http://127.0.0.1:9", "http://localhost:9", "http://[::1]:9"} {
		client := &Client{BaseURL: base}
		if err := client.allowDeviceTokenURL(base + "/oauth/token"); err != nil {
			t.Fatalf("rejected loopback %s: %v", base, err)
		}
	}
}

func TestStepUpManualLinkShowsHTTPAndHidesLoopback(t *testing.T) {
	cases := []struct {
		name    string
		link    string
		visible bool
	}{
		{name: "local atrium", link: "http://auth.lvh.me:8080/device?user_code=ABCD-EFGH", visible: true},
		{name: "loopback", link: "http://127.0.0.1/device?secret=hidden", visible: false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if strings.HasSuffix(r.URL.Path, "/broker-sessions") {
					calls++
					if calls == 1 {
						w.WriteHeader(http.StatusForbidden)
						_, _ = w.Write([]byte(`{"code":"STEP_UP_REQUIRED","authorize_url":"` + tc.link + `"}`))
						return
					}
					_, _ = w.Write([]byte(`{"id":"agent-1","name":"CLI","expires_at":"2026-12-21T00:15:00Z"}`))
					return
				}
				if strings.HasSuffix(r.URL.Path, "/env") {
					_, _ = w.Write([]byte(`{"env":{}}`))
					return
				}
				_, _ = w.Write([]byte(`{"integrations":[]}`))
			}))
			defer api.Close()

			var stderr strings.Builder
			session := Session{
				Access:   "research-tooling",
				Argv:     []string{"/bin/sh", "-c", "true"},
				BaseURL:  api.URL,
				Token:    "session-token",
				Stdout:   io.Discard,
				Stderr:   &stderr,
				pollWait: time.Millisecond,
				openLink: func(string) error { return errors.New("launch failed") },
			}
			if err := session.Start(context.Background()); err != nil {
				t.Fatal(err)
			}
			out := stderr.String()
			if !strings.Contains(out, "could not open the step-up page") {
				t.Fatalf("log = %q", out)
			}
			if tc.visible {
				if !strings.Contains(out, tc.link) {
					t.Fatalf("log hid %s: %q", tc.link, out)
				}
				return
			}
			if strings.Contains(out, "secret=hidden") || strings.Contains(out, tc.link) {
				t.Fatalf("log showed an unsafe link: %q", out)
			}
		})
	}
}

func TestStepUpShowsVerificationURLWhenBrowserCannotLaunch(t *testing.T) {
	const (
		link     = "https://accounts.example/device?user_code=ABCD-EFGH"
		userCode = "ABCD-EFGH"
	)
	for _, goos := range []string{"linux", "windows"} {
		t.Run(goos, func(t *testing.T) {
			previous := loginGOOS
			loginGOOS = goos
			t.Cleanup(func() { loginGOOS = previous })
			if loginGOOS == "darwin" {
				t.Fatal("this test would launch a browser")
			}
			if err := openLoginLink(link); !errors.Is(err, errBrowserLaunchUnsupported) {
				t.Fatalf("openLoginLink error = %v", err)
			}

			calls := 0
			api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if strings.HasSuffix(r.URL.Path, "/broker-sessions") {
					calls++
					if calls == 1 {
						w.WriteHeader(http.StatusForbidden)
						raw, err := json.Marshal(map[string]any{
							"code":          "STEP_UP_REQUIRED",
							"authorize_url": link,
							"user_code":     userCode,
						})
						if err != nil {
							t.Errorf("marshal challenge: %v", err)
							return
						}
						_, _ = w.Write(raw)
						return
					}
					_, _ = w.Write([]byte(`{"id":"agent-1","name":"CLI","expires_at":"2026-12-21T00:15:00Z"}`))
					return
				}
				if strings.HasSuffix(r.URL.Path, "/env") {
					_, _ = w.Write([]byte(`{"env":{}}`))
					return
				}
				_, _ = w.Write([]byte(`{"integrations":[]}`))
			}))
			defer api.Close()

			var stderr strings.Builder
			session := Session{
				Access:   "research-tooling",
				Argv:     []string{"/bin/sh", "-c", "true"},
				BaseURL:  api.URL,
				Token:    "session-token",
				Stdout:   io.Discard,
				Stderr:   &stderr,
				pollWait: time.Millisecond,
			}
			if err := session.Start(context.Background()); err != nil {
				t.Fatal(err)
			}
			out := stderr.String()
			if strings.Count(out, link) != 1 {
				t.Fatalf("verification URL count = %d, log = %q", strings.Count(out, link), out)
			}
			if !strings.Contains(out, "could not open the step-up page") || !strings.Contains(out, errBrowserLaunchUnsupported.Error()) {
				t.Fatalf("log = %q", out)
			}
			if !strings.Contains(out, "step-up code: "+userCode) {
				t.Fatalf("log hid the user code: %q", out)
			}
		})
	}
}
