package broker

import (
	"context"
	"crypto/tls"
	"encoding/pem"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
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
	if !strings.Contains(joined, "ANTHROPIC_API_KEY=sk-ant") {
		t.Fatal("missing provider env")
	}
	if strings.Contains(joined, "http://old") {
		t.Fatal("old proxy was kept")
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
	err = RunChild(context.Background(), []string{"/bin/sh", "-c", "printf %s \"$ANTHROPIC_API_KEY\"; printf %s \"$GITHUB_TOKEN\""}, ChildEnv(nil, values, "http://127.0.0.1:9", ""), &stdout, io.Discard)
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

// AC1: the keychain write must not carry the secret in the process args,
// where `ps` can show it. It travels on stdin instead.
func TestKeychainWriteKeepsSecretOutOfProcessArgs(t *testing.T) {
	const secret = "ghp_test_secret_value"
	cmd := keychainPutCommand("envsync-broker-test", "hdr:host:Authorization", secret)
	for _, arg := range cmd.Args {
		if strings.Contains(arg, secret) {
			t.Fatalf("secret visible in process args: %q", arg)
		}
	}
	if last := cmd.Args[len(cmd.Args)-1]; last != "-w" {
		t.Fatalf("password flag must be last and valueless, got %q", last)
	}
	stdin, ok := cmd.Stdin.(io.Reader)
	if !ok {
		t.Fatal("password must be supplied through stdin")
	}
	raw, err := io.ReadAll(stdin)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(raw)) != secret {
		t.Fatalf("stdin = %q, want the secret", raw)
	}
}

// AC2: the proxy must refuse any bind that is not loopback.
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

// AC3: only https login URLs may be opened, and only once per URL.
func TestLoginOpenerOpensOnlyHTTPSOnce(t *testing.T) {
	var opened []string
	opener := &loginOpener{
		opened: map[string]bool{},
		open: func(link string) error {
			opened = append(opened, link)
			return nil
		},
	}
	opener.Open("http://accounts.example.com/login")
	opener.Open("javascript:alert(1)")
	opener.Open("https://")
	opener.Open("https://accounts.example.com/login")
	opener.Open("https://accounts.example.com/login")
	if len(opened) != 1 || opened[0] != "https://accounts.example.com/login" {
		t.Fatalf("opened = %v, want exactly one https open", opened)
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
		Matched:     true,
		MITM:        true,
		Integration: "Pinger",
		Headers:     map[string]string{"X-Token": "hdr-secret"},
		Query:       next,
	}, nil
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

// AC5: two requests with different queries must not leak each other's query
// through the cached inject result.
func TestCachedInjectDoesNotReplayPreviousQuery(t *testing.T) {
	var mu sync.Mutex
	var queries []url.Values
	proxy := &Proxy{
		Injector: echoQueryInjector{},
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

	for _, target := range []string{"/data?first=1", "/data?second=2"} {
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
	if queries[0].Get("first") != "1" || queries[0].Get("api_key") != "injected-secret" {
		t.Fatalf("first upstream query = %v", queries[0])
	}
	if queries[1].Get("second") != "2" {
		t.Fatalf("second request lost its own query: %v", queries[1])
	}
	if queries[1].Get("first") != "" {
		t.Fatalf("cached inject replayed the first query: %v", queries[1])
	}
	if queries[1].Get("api_key") != "injected-secret" {
		t.Fatalf("cached inject dropped the injected key: %v", queries[1])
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
	return "https://localhost:" + port
}

// AC4: a child process must reach both a public https site and the brokered
// host, because the CA file is the system bundle plus the broker CA.
func TestChildProcessTrustsPublicAndBrokeredHosts(t *testing.T) {
	if probe := os.Getenv("ENSYNC_BROKER_CA_PROBE"); probe != "" {
		runChildTrustProbe(t, probe)
		return
	}

	// The public site: its self-signed cert stands in for the system bundle.
	public := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer public.Close()

	// The brokered host: served with a cert signed by the broker CA.
	ca, err := NewAuthority()
	if err != nil {
		t.Fatal(err)
	}
	brokered := startBrokeredServer(t, ca)

	systemPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: public.Certificate().Raw})
	caFile, err := os.CreateTemp(t.TempDir(), "envsync-broker-ca-*.pem")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := caFile.Write(MergeCABundle(systemPEM, ca.PEM())); err != nil {
		t.Fatal(err)
	}
	caFile.Close()

	env := ChildEnv(nil, map[string]string{}, "http://127.0.0.1:9", caFile.Name())
	env = append(env, "ENSYNC_BROKER_CA_PROBE="+public.URL+","+brokered)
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
	client := &http.Client{Transport: &http.Transport{Proxy: nil}}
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
