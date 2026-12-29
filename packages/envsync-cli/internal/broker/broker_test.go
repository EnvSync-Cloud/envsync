package broker

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

type countingInjector struct {
	mu    sync.Mutex
	calls int
	match string
}

func (c *countingInjector) Inject(_ context.Context, host, path string, _ map[string]string) (InjectResult, error) {
	c.mu.Lock()
	c.calls++
	c.mu.Unlock()
	if host == c.match && path == "/user" {
		return InjectResult{
			Matched:     true,
			MITM:        true,
			Integration: "GitHub",
			Headers:     map[string]string{"Authorization": "Bearer ghp_test"},
		}, nil
	}
	return InjectResult{}, nil
}

func (c *countingInjector) Calls() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.calls
}

func TestProxyInjectsOnceAndLeavesOtherHostsAlone(t *testing.T) {
	seen := map[string]string{}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen[r.Host] = r.Header.Get("Authorization")
		w.WriteHeader(http.StatusNoContent)
	}))
	defer upstream.Close()

	store := NewMemoryStore()
	creds := NewHostCredManager(store)
	injector := &countingInjector{match: "api.github.com"}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	addr, err := Listen(ctx, "127.0.0.1:0", &Proxy{
		Injector: injector,
		Creds:    creds,
		Transport: &http.Transport{DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, network, upstream.Listener.Addr().String())
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(&url.URL{Scheme: "http", Host: addr})}}
	for i := 0; i < 2; i++ {
		res, err := client.Get("http://api.github.com/user")
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusNoContent {
			t.Fatalf("status %d", res.StatusCode)
		}
	}
	res, err := client.Get("http://example.com/user")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if seen["api.github.com"] != "Bearer ghp_test" {
		t.Fatalf("github header = %q", seen["api.github.com"])
	}
	if seen["example.com"] != "" {
		t.Fatalf("example header = %q", seen["example.com"])
	}
	if injector.Calls() != 2 {
		t.Fatalf("inject calls = %d, want 2", injector.Calls())
	}
	if err := creds.Close(); err != nil {
		t.Fatal(err)
	}
	if store.Len() != 0 {
		t.Fatalf("keychain items left = %d", store.Len())
	}
}

func TestChildEnvKeepsNamedSecretsOffUnrelatedNames(t *testing.T) {
	env := ChildEnv(
		[]string{"PATH=/usr/bin", "ENVSYNC_ACCESS_TOKEN=session", "HTTP_PROXY=http://old"},
		map[string]string{"ANTHROPIC_API_KEY": "sk-ant"},
		"http://127.0.0.1:9",
		"/tmp/ca.pem",
	)
	joined := strings.Join(env, "\n")
	if strings.Contains(joined, "session") {
		t.Fatal("child received the EnvSync session")
	}
	if strings.Contains(joined, "ANTHROPIC_API_KEY") || strings.Contains(joined, "sk-ant") {
		t.Fatal("proxy mode put the provider secret in the child")
	}
	if strings.Contains(joined, "http://old") {
		t.Fatal("old proxy was kept")
	}
	if !strings.Contains(joined, "HTTP_PROXY=http://127.0.0.1:9") || !strings.Contains(joined, "SSL_CERT_FILE=/tmp/ca.pem") {
		t.Fatal("proxy mode dropped the proxy URL or CA bundle")
	}
}

func TestRunChildSeesOnlyRequestedEnv(t *testing.T) {
	if _, err := os.Stat("/bin/sh"); err != nil {
		t.Skip(err)
	}
	store := NewMemoryStore()
	creds := NewHostCredManager(store)
	values, err := creds.EnvMap(map[string]string{"ANTHROPIC_API_KEY": "sk-ant-test"})
	if err != nil {
		t.Fatal(err)
	}
	var stdout strings.Builder
	err = RunChild(context.Background(), []string{"/bin/sh", "-c", "printf %s \"$ANTHROPIC_API_KEY\"; printf %s \"$GITHUB_TOKEN\""}, ChildEnv(nil, values, "", ""), &stdout, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if stdout.String() != "sk-ant-test" {
		t.Fatalf("child env = %q", stdout.String())
	}
	if err := creds.Close(); err != nil {
		t.Fatal(err)
	}
	if store.Len() != 0 {
		t.Fatalf("stored items left = %d", store.Len())
	}
}

// AC1: the keychain write must not carry the secret in the process args or
// as a raw stdin password. `security -i` receives only the hex form.
func TestKeychainWriteKeepsSecretOutOfProcessArgs(t *testing.T) {
	const secret = "ghp_test_secret_value"
	cmd, err := keychainPutCommand("envsync-broker-test", "hdr:host:Authorization", secret, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(cmd.Args) != 2 || cmd.Args[0] != securityBin || cmd.Args[1] != "-i" {
		t.Fatalf("args = %q, want security -i only", cmd.Args)
	}
	if cmd.Stdout != io.Discard || cmd.Stderr != io.Discard {
		t.Fatal("security stdout and stderr must be discarded")
	}
	raw, err := io.ReadAll(cmd.Stdin)
	if err != nil {
		t.Fatal(err)
	}
	text := string(raw)
	if strings.Contains(text, secret) {
		t.Fatal("secret visible on stdin")
	}
	const marker = `-X "`
	start := strings.Index(text, marker)
	if start < 0 {
		t.Fatal("stdin missing hex password")
	}
	start += len(marker)
	end := strings.Index(text[start:], `"`)
	if end < 0 {
		t.Fatal("stdin missing hex password")
	}
	decoded, err := hex.DecodeString(text[start : start+end])
	if err != nil || string(decoded) != secret {
		t.Fatal("stdin hex does not match the secret")
	}
	for _, name := range []string{"bad\naccount", "bad\raccount", "bad\x7fname"} {
		cmd, err := keychainPutCommand("envsync-broker-test", name, secret, "")
		if err == nil || cmd != nil {
			t.Fatalf("control character in account was accepted")
		}
	}
	if !secretStored(secret, secret) || !secretStored("a\nb", hex.EncodeToString([]byte("a\nb"))) {
		t.Fatal("readback comparison rejected a stored secret")
	}
	if secretStored("deadbeef", "6869") {
		t.Fatal("hex comparison decoded a different secret")
	}
}

// AC2: the proxy must refuse any bind that is not loopback.
func TestBrokerStepUpOpensOnceAndRetries(t *testing.T) {
	opens := 0
	calls := 0
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/broker-sessions") {
			calls++
			if calls == 1 {
				w.WriteHeader(http.StatusForbidden)
				_, _ = w.Write([]byte(`{"code":"STEP_UP_REQUIRED","authorize_url":"https://accounts.example/oauth/authorize?state=step-secret"}`))
				return
			}
			_, _ = w.Write([]byte(`{"id":"agent-1","name":"CLI","expires_at":"2026-12-20T08:00:00Z"}`))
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
		openLink: func(link string) error {
			opens++
			if !strings.Contains(link, "step-secret") {
				t.Fatal("step-up link was not opened")
			}
			return nil
		},
	}
	if err := session.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if opens != 1 || calls != 2 {
		t.Fatalf("opens=%d calls=%d", opens, calls)
	}
	out := stderr.String()
	if !strings.Contains(out, "step-up required: accounts.example") {
		t.Fatalf("step-up log = %q", out)
	}
	if !strings.Contains(out, "agent CLI until 2026-12-20T08:00:00Z") {
		t.Fatalf("agent log = %q", out)
	}
	if strings.Contains(out, "step-secret") {
		t.Fatal("step-up log included the authorize query")
	}
}

// Each step-up poll returns a new authorize_url (new state). The browser must
// still be opened only once across polls.
func TestBrokerStepUpOpensOnceAcrossChangingAuthorizeURLs(t *testing.T) {
	opens := 0
	calls := 0
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/broker-sessions") {
			calls++
			if calls <= 2 {
				w.WriteHeader(http.StatusForbidden)
				_, _ = fmt.Fprintf(w, `{"code":"STEP_UP_REQUIRED","authorize_url":"https://accounts.example/oauth/authorize?state=step-secret-%d"}`, calls)
				return
			}
			_, _ = w.Write([]byte(`{"id":"agent-1","name":"CLI","expires_at":"2026-12-20T08:00:00Z"}`))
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
		openLink: func(string) error {
			opens++
			return nil
		},
	}
	if err := session.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if opens != 1 || calls != 3 {
		t.Fatalf("opens=%d calls=%d, want opens=1 calls=3", opens, calls)
	}
	if n := strings.Count(stderr.String(), "step-up required"); n != 1 {
		t.Fatalf("step-up required printed %d times, want 1: %q", n, stderr.String())
	}
}

func TestListenRejectsNonLoopbackBind(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	for _, addr := range []string{"0.0.0.0:13337", "192.0.2.10:13337", ":13337", "example.com:13337"} {
		if got, err := Listen(ctx, addr, &Proxy{}); err == nil {
			t.Fatalf("Listen(%q) bound %q, want a refusal", addr, got)
		} else if !strings.Contains(err.Error(), "loopback") {
			t.Fatalf("Listen(%q) error = %q, want a loopback refusal", addr, err)
		}
	}
	if _, err := Listen(ctx, "127.0.0.1:0", &Proxy{}); err != nil {
		t.Fatalf("loopback bind refused: %v", err)
	}
	if _, err := Listen(ctx, "localhost:0", &Proxy{}); err != nil {
		t.Fatalf("localhost bind refused: %v", err)
	}
}

// AC3: only https login URLs may be opened, and only once per URL. On darwin
// the launcher is an absolute path, and a failed open is returned and retried
// rather than marked opened.
func TestLoginOpenerOpensOnlyHTTPSOnce(t *testing.T) {
	var opened []string
	opener := &loginOpener{
		opened: map[string]bool{},
		open: func(link string) error {
			opened = append(opened, link)
			return nil
		},
	}
	_ = opener.Open("http://accounts.example.com/login")
	_ = opener.Open("javascript:alert(1)")
	_ = opener.Open("https://")
	_ = opener.Open("https://accounts.example.com/login")
	_ = opener.Open("https://accounts.example.com/login")
	if len(opened) != 1 || opened[0] != "https://accounts.example.com/login" {
		t.Fatalf("opened = %v, want exactly one https open", opened)
	}

	// A failed open is returned and is not marked opened, so every following
	// poll retries it instead of treating it as done.
	attempts := 0
	failed := &loginOpener{
		opened: map[string]bool{},
		open: func(string) error {
			attempts++
			return errors.New("launch failed")
		},
	}
	for i := 0; i < 3; i++ {
		if err := failed.Open("https://accounts.example.com/login"); err == nil {
			t.Fatal("a failed open must be returned")
		}
	}
	if attempts != 3 {
		t.Fatalf("failed open attempts = %d, want 3 (retried every poll)", attempts)
	}
	if failed.opened["https://accounts.example.com/login"] {
		t.Fatal("a failed open must not be marked opened")
	}

	// The darwin launcher runs from an absolute path, never a PATH lookup.
	cmd := openBrowserCommand("https://accounts.example.com/login")
	if cmd.Path != darwinOpenBin || !filepath.IsAbs(cmd.Path) {
		t.Fatalf("open path = %q, want the absolute %q", cmd.Path, darwinOpenBin)
	}
	if len(cmd.Args) != 2 || cmd.Args[0] != darwinOpenBin || cmd.Args[1] != "https://accounts.example.com/login" {
		t.Fatalf("open args = %q, want %q followed by the link", cmd.Args, darwinOpenBin)
	}
}

// AC2: an https URL with userinfo, or a loopback, link-local or metadata
// host, must never be opened.
func TestLoginOpenerRejectsUnsafeHTTPS(t *testing.T) {
	var opened []string
	opener := &loginOpener{
		opened: map[string]bool{},
		open: func(link string) error {
			opened = append(opened, link)
			return nil
		},
	}
	unsafe := []string{
		"https://user:pass@accounts.example.com/login",
		"https://alice@accounts.example.com/login",
		"https://127.0.0.1/login",
		"https://[::1]/login",
		"https://localhost:8443/login",
		"https://app.localhost/login",
		"https://169.254.169.254/latest/meta-data/",
		"https://[fe80::1]/login",
		"https://metadata.google.internal/computeMetadata/v1/",
		"https://instance-data/latest/meta-data/",
		"https://100.100.100.200/latest/meta-data/",
		"https://[fd00:ec2::254]/latest/meta-data/",
		// Same addresses, written the way a browser still parses them.
		"https://[fe80::1%25lo0]/login",
		"https://[fd00:ec2:0:0:0:0:0:254]/latest/meta-data/",
		"https://[::ffff:100.100.100.200]/latest/meta-data/",
		"https://[::127.0.0.1]/login",
		"https://[::7f00:1]/login",
		"https://[64:ff9b::7f00:1]/login",
		"https://[2002:7f00:1::]/login",
		"https://2130706433/login",
		"https://127.1/login",
		"https://127.0.1/login",
		"https://0177.0.0.1/login",
		"https://0x7f000001/login",
		"https://0x7f.0.0.1/login",
		"https://0/login",
		"https://2852039166/latest/meta-data/",
		"https://1684301000/latest/meta-data/",
		"https://127。0。0。1/login",
		"https://１２７．０．０．１/login",
		"https://¹²⁷.⁰.⁰.¹/login",
		"https://①②⑦.⓪.⓪.①/login",
		"https://metadata。google。internal/login",
	}
	for _, link := range unsafe {
		if isHTTPSLoginURL(link) {
			t.Errorf("isHTTPSLoginURL(%q) = true, want false", link)
		}
		if err := opener.Open(link); err == nil {
			t.Errorf("Open(%q) was accepted, want a refusal", link)
		}
	}
	if len(opened) != 0 {
		t.Fatalf("opened %v, want nothing", opened)
	}
	// A public provider, a public address, and an on-prem private address stay
	// openable. NAT64 and 6to4 of a public address are not loopback.
	allowed := []string{
		"https://accounts.example.com/login",
		"https://1.1.1.1/login",
		"https://10.1.2.3/login",
		"https://[2001:db8::1]/login",
		"https://[64:ff9b::8.8.8.8]/login",
		"https://[2002:0808:0808::]/login",
	}
	for _, link := range allowed {
		if !isHTTPSLoginURL(link) {
			t.Errorf("isHTTPSLoginURL(%q) = false, want true", link)
		}
	}
}

// AC1: the login log line carries the host only — never the link, its query
// string or the OAuth state.
func TestLoginLogHasHostOnly(t *testing.T) {
	const state = "oauth-state-7f3d"
	link := "https://accounts.example.com/o/oauth2/auth?client_id=app&state=" + state + "&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcb"
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/start") {
			_, _ = w.Write([]byte(`{"authorize_url":` + strconv.Quote(link) + `}`))
			return
		}
		_, _ = w.Write([]byte(`{"integrations":[{"id":"int-1","name":"GitHub","status":"pending_auth"}]}`))
	}))
	defer api.Close()

	var opened []string
	var stderr strings.Builder
	s := Session{
		Access:  "research-tooling",
		BaseURL: api.URL,
		Token:   "session-token",
		Stderr:  &stderr,
		openLink: func(link string) error {
			opened = append(opened, link)
			return nil
		},
	}
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	client := &Client{BaseURL: api.URL, Token: "session-token"}
	if err := s.waitForOAuth(ctx, client); err == nil {
		t.Fatal("the wait must end on the context deadline")
	}
	if len(opened) == 0 {
		t.Fatal("the login page was never opened")
	}
	out := stderr.String()
	if !strings.Contains(out, "accounts.example.com") {
		t.Fatalf("log line dropped the host: %q", out)
	}
	for _, leaked := range []string{"https://", "://", "?", "state", state, "client_id", "redirect_uri", "/o/oauth2"} {
		if strings.Contains(out, leaked) {
			t.Fatalf("log line leaked %q: %q", leaked, out)
		}
	}
}

func TestWaitForOAuthCompletesViaLoopbackCallback(t *testing.T) {
	var mu sync.Mutex
	granted := false
	var sawRedirect string
	var callbackBody string
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		done := granted
		mu.Unlock()
		if strings.HasSuffix(r.URL.Path, "/callback") && r.Method == http.MethodPost {
			raw, _ := io.ReadAll(io.LimitReader(r.Body, 1<<16))
			mu.Lock()
			callbackBody = string(raw)
			granted = true
			mu.Unlock()
			_, _ = w.Write([]byte(`{"status":"active"}`))
			return
		}
		if strings.HasSuffix(r.URL.Path, "/start") {
			redirect := r.URL.Query().Get("redirect_uri")
			mu.Lock()
			sawRedirect = redirect
			mu.Unlock()
			link := "https://accounts.example.com/o/oauth2/auth?state=oauth-state-loop&redirect_uri=" + url.QueryEscape(redirect)
			_, _ = w.Write([]byte(`{"authorize_url":` + strconv.Quote(link) + `,"state":"oauth-state-loop"}`))
			return
		}
		status := "pending_auth"
		if done {
			status = "active"
		}
		_, _ = w.Write([]byte(`{"integrations":[{"id":"int-1","name":"GitHub","status":"` + status + `"}]}`))
	}))
	defer api.Close()

	var stderr strings.Builder
	s := Session{
		Access:   "research-tooling",
		BaseURL:  api.URL,
		Token:    "session-token",
		Stderr:   &stderr,
		pollWait: 20 * time.Millisecond,
		openLink: func(link string) error {
			parsed, err := url.Parse(link)
			if err != nil {
				t.Fatal(err)
			}
			redirect := parsed.Query().Get("redirect_uri")
			state := parsed.Query().Get("state")
			go func() {
				target := redirect + "?code=auth-code&state=" + url.QueryEscape(state)
				for i := 0; i < 40; i++ {
					res, err := http.Get(target)
					if err == nil {
						res.Body.Close()
						return
					}
					time.Sleep(15 * time.Millisecond)
				}
			}()
			return nil
		},
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	client := &Client{BaseURL: api.URL, Token: "session-token"}
	if err := s.waitForOAuth(ctx, client); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	defer mu.Unlock()
	if sawRedirect == "" || !strings.HasPrefix(sawRedirect, "http://127.0.0.1:") {
		t.Fatalf("redirect_uri = %q", sawRedirect)
	}
	if !strings.Contains(callbackBody, `"code":"auth-code"`) {
		t.Fatalf("callback body = %q", callbackBody)
	}
	out := stderr.String()
	if strings.Contains(out, "auth-code") || strings.Contains(out, "oauth-state-loop") {
		t.Fatalf("logs leaked oauth material: %q", out)
	}
}

type echoQueryInjector struct{}

func (echoQueryInjector) Inject(_ context.Context, host, path string, query map[string]string) (InjectResult, error) {
	// Like the API: echo the request query and add the injected param.
	next := map[string]string{}
	for name, value := range query {
		next[name] = value
	}
	next["api_key"] = "injected-secret"
	return InjectResult{
		Matched:           true,
		MITM:              true,
		Integration:       "Pinger",
		Headers:           map[string]string{"X-Token": "hdr-secret"},
		Query:             next,
		InjectedQueryKeys: []string{"api_key"},
	}, nil
}

// equalValueInjector injects a query key whose value equals the request's own
// value for that key — the case where an echo diff would drop the injected key.
type equalValueInjector struct{}

func (equalValueInjector) Inject(_ context.Context, host, path string, query map[string]string) (InjectResult, error) {
	next := map[string]string{}
	for name, value := range query {
		next[name] = value
	}
	next["api_key"] = query["api_key"]
	return InjectResult{
		Matched:           true,
		MITM:              true,
		Integration:       "Pinger",
		Query:             next,
		InjectedQueryKeys: []string{"api_key"},
	}, nil
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

// AC5: two requests with different queries must not leak each other's query
// through the cached inject result, and an injected key whose value equals the
// request's own value is still cached — it is the API's key, not the caller's.
func TestCachedInjectDoesNotReplayPreviousQuery(t *testing.T) {
	var mu sync.Mutex
	var queries []url.Values
	proxy := &Proxy{
		Injector: equalValueInjector{},
		Creds:    NewHostCredManager(NewMemoryStore()),
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			mu.Lock()
			queries = append(queries, req.URL.Query())
			mu.Unlock()
			return &http.Response{
				StatusCode: http.StatusNoContent,
				Header:     http.Header{},
				Body:       io.NopCloser(strings.NewReader("")),
			}, nil
		}),
	}
	server := httptest.NewServer(proxy)
	defer server.Close()

	// The first request carries the injected key itself, with the same value
	// the API hands back for it.
	for _, target := range []string{"/data?first=1&api_key=echo-me", "/data?second=2"} {
		res, err := http.Get(server.URL + target)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
	}

	mu.Lock()
	defer mu.Unlock()
	if len(queries) != 2 {
		t.Fatalf("upstream saw %d requests, want 2", len(queries))
	}
	if queries[0].Get("first") != "1" || queries[0].Get("api_key") != "echo-me" {
		t.Fatalf("first upstream query = %v", queries[0])
	}
	if queries[1].Get("second") != "2" {
		t.Fatalf("second request lost its own query: %v", queries[1])
	}
	if queries[1].Get("first") != "" {
		t.Fatalf("cached inject replayed the first query: %v", queries[1])
	}
	if queries[1].Get("api_key") != "echo-me" {
		t.Fatalf("cached inject dropped the injected key it shares with the request value: %v", queries[1])
	}
}

func startBrokeredServer(t *testing.T, ca *Authority) string {
	t.Helper()
	leaf, err := ca.HostCert("localhost")
	if err != nil {
		t.Fatal(err)
	}
	ln, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{Certificates: []tls.Certificate{leaf}})
	if err != nil {
		t.Fatal(err)
	}
	_, port, err := net.SplitHostPort(ln.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})}
	go func() { _ = server.Serve(ln) }()
	t.Cleanup(func() { server.Close() })
	// Dial 127.0.0.1. The leaf only has a localhost DNS name; the probe sets ServerName.
	return "https://127.0.0.1:" + port
}

func TestSystemBundlePEM(t *testing.T) {
	t.Setenv("SSL_CERT_FILE", "")
	raw, err := systemBundlePEM()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), "BEGIN CERTIFICATE") {
		t.Fatal("system bundle is not PEM")
	}
}

// AC4: a child process must reach both a public https site and the brokered
// host, because the CA file is the system bundle plus the broker CA.
func TestChildProcessTrustsPublicAndBrokeredHosts(t *testing.T) {
	if probe := os.Getenv("ENSYNC_BROKER_CA_PROBE"); probe != "" {
		runChildTrustProbe(t, probe)
		return
	}

	// The public site's CA stands in for the system bundle. The brokered
	// host uses a second CA. Both are real CAs with a localhost DNS name.
	publicCA, err := NewAuthority()
	if err != nil {
		t.Fatal(err)
	}
	brokerCA, err := NewAuthority()
	if err != nil {
		t.Fatal(err)
	}
	publicURL := startBrokeredServer(t, publicCA)
	brokered := startBrokeredServer(t, brokerCA)

	merged := MergeCABundle(publicCA.PEM(), brokerCA.PEM())
	if !strings.Contains(string(merged), string(publicCA.PEM())) || !strings.Contains(string(merged), string(brokerCA.PEM())) {
		t.Fatal("merged bundle dropped a CA")
	}
	caFile, err := os.CreateTemp(t.TempDir(), "envsync-broker-ca-*.pem")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := caFile.Write(merged); err != nil {
		t.Fatal(err)
	}
	if err := caFile.Close(); err != nil {
		t.Fatal(err)
	}

	env := ChildEnv(nil, map[string]string{}, "http://127.0.0.1:9", caFile.Name())
	env = append(env, "ENSYNC_BROKER_CA_PROBE="+publicURL+","+brokered)
	var stdout strings.Builder
	err = RunChild(
		context.Background(),
		[]string{os.Args[0], "-test.run=^TestChildProcessTrustsPublicAndBrokeredHosts$", "-test.count=1"},
		env,
		&stdout,
		io.Discard,
	)
	if err != nil {
		t.Fatalf("child probes failed: %v\n%s", err, stdout.String())
	}
	if !strings.Contains(stdout.String(), "trusted both") {
		t.Fatalf("child output = %q, want the trust marker", stdout.String())
	}
}

func runChildTrustProbe(t *testing.T, urls string) {
	caFile := os.Getenv("SSL_CERT_FILE")
	if caFile == "" || os.Getenv("REQUESTS_CA_BUNDLE") != caFile || os.Getenv("NODE_EXTRA_CA_CERTS") != caFile {
		t.Fatal("CA env vars do not name one bundle")
	}
	pemBytes, err := os.ReadFile(caFile)
	if err != nil {
		t.Fatal(err)
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(pemBytes) {
		t.Fatal("bundle has no certificates")
	}
	// The probe loads the bundle the broker pointed at. The platform verifier
	// does not honor SSL_CERT_FILE on every OS (Go on darwin uses the system
	// trust store). The fixture certs name localhost, and the servers listen
	// on 127.0.0.1, so ServerName stays localhost.
	client := &http.Client{Transport: &http.Transport{
		Proxy: nil,
		TLSClientConfig: &tls.Config{
			RootCAs:    pool,
			ServerName: "localhost",
		},
	}}
	for _, target := range strings.Split(urls, ",") {
		res, err := client.Get(target)
		if err != nil {
			t.Fatalf("probe %s: %v", target, err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusNoContent {
			t.Fatalf("probe %s: status %d", target, res.StatusCode)
		}
	}
	fmt.Println("trusted both")
}
