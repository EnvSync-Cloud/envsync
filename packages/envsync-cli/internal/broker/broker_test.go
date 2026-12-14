package broker

import (
	"context"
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
