package broker

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

// TestProxyIsOffUnlessFlagGiven covers V1b-AC-6: the local proxy is off unless
// the proxy flag is given — the direct API is the default, and with no flag the
// child gets no broker listener, no broker CA file and no proxy variable.
func TestProxyIsOffUnlessFlagGiven(t *testing.T) {
	if _, err := os.Stat("/bin/sh"); err != nil {
		t.Skip(err)
	}
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/env") {
			_, _ = w.Write([]byte(`{"env":{"API_TOKEN":"dev157-child-secret"}}`))
			return
		}
		_, _ = w.Write([]byte(`{"integrations":[]}`))
	}))
	defer api.Close()

	run := func(t *testing.T, proxyAddr string) string {
		t.Helper()
		dir := t.TempDir()
		out := filepath.Join(dir, "child-env.log")
		session := Session{
			Access:    "research-tooling",
			ProxyAddr: proxyAddr,
			Argv:      []string{"/bin/sh", "-c", "env > " + out},
			BaseURL:   api.URL,
			Token:     "session-token",
			Stdout:    io.Discard,
			Stderr:    io.Discard,
		}
		if err := session.Start(context.Background()); err != nil {
			t.Fatal(err)
		}
		raw, err := os.ReadFile(out)
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}

	// Without the proxy flag the access-tree values are injected and nothing
	// broker-related reaches the child. A blank flag is the same mode.
	for _, proxyAddr := range []string{"", "   "} {
		direct := run(t, proxyAddr)
		if !strings.Contains(direct, "API_TOKEN=dev157-child-secret") {
			t.Fatalf("proxy %q did not inject the access tree values:\n%s", proxyAddr, direct)
		}
		for _, marker := range []string{"HTTP_PROXY=http://127.0.0.1", "HTTPS_PROXY=http://127.0.0.1", "envsync-broker-ca-"} {
			if strings.Contains(direct, marker) {
				t.Fatalf("direct mode leaked %q:\n%s", marker, direct)
			}
		}
	}

	// With the proxy flag the listener and the merged bundle are wired in,
	// and the access-tree secret name and value stay out of the child.
	proxied := run(t, "127.0.0.1:0")
	if strings.Contains(proxied, "API_TOKEN=") || strings.Contains(proxied, "dev157-child-secret") {
		t.Fatalf("proxy mode put the access-tree secret in the child:\n%s", proxied)
	}
	if !strings.Contains(proxied, "HTTP_PROXY=http://127.0.0.1:") {
		t.Fatalf("proxy mode did not point the child at the broker:\n%s", proxied)
	}
	if !strings.Contains(proxied, "envsync-broker-ca-") {
		t.Fatalf("proxy mode did not hand the child a broker CA bundle:\n%s", proxied)
	}
	for _, caVar := range []string{"SSL_CERT_FILE=", "NODE_EXTRA_CA_CERTS=", "REQUESTS_CA_BUNDLE="} {
		if !strings.Contains(proxied, caVar) {
			t.Fatalf("proxy mode missing %s:\n%s", caVar, proxied)
		}
	}
}

// AC4: the cached query keys come from the API's injected_query_keys list, so
// an injected key whose value equals the request's own value is kept and an
// echoed caller key never is. An API that sends no list keeps the old echo
// diff: only additions whose value differs survive.
func TestInjectedQueryCachesOnlyListedKeys(t *testing.T) {
	request := map[string]string{"first": "1", "api_key": "echo-me"}
	response := map[string]string{"first": "1", "api_key": "echo-me", "extra": "x"}

	got := injectedQuery(request, response, []string{"api_key"})
	if !reflect.DeepEqual(got, map[string]string{"api_key": "echo-me"}) {
		t.Fatalf("listed keys = %v, want the injected api_key only", got)
	}

	unlisted := injectedQuery(map[string]string{"api_key": "echo-me"}, map[string]string{"api_key": "echo-me", "extra": "x"}, nil)
	if !reflect.DeepEqual(unlisted, map[string]string{"extra": "x"}) {
		t.Fatalf("unlisted keys = %v, want the addition only", unlisted)
	}
}

// TestInjectCacheHoldsOnlyInjectedKeyNames covers V1b-AC-8: the proxy cache
// keeps only the injected header and query parameter names for a host and
// path — never values and never anything from the request's own query string.
func TestInjectCacheHoldsOnlyInjectedKeyNames(t *testing.T) {
	creds := NewHostCredManager(NewMemoryStore())
	proxy := &Proxy{
		Injector: echoQueryInjector{},
		Creds:    creds,
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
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

	if len(creds.injects) != 1 {
		t.Fatalf("cache entries = %d, want 1", len(creds.injects))
	}
	for key, entry := range creds.injects {
		if strings.Join(entry.Query, ",") != "api_key" {
			t.Fatalf("cache %q holds query names %v, want [api_key]", key, entry.Query)
		}
		if strings.Join(entry.Headers, ",") != "X-Token" {
			t.Fatalf("cache %q holds header names %v, want [X-Token]", key, entry.Headers)
		}
	}
	dump := ""
	for key, entry := range creds.injects {
		dump += key + " " + strings.Join(entry.Headers, ",") + " " + strings.Join(entry.Query, ",")
	}
	for _, leaked := range []string{"injected-secret", "hdr-secret", "first", "second"} {
		if strings.Contains(dump, leaked) {
			t.Fatalf("cache dump holds %q: %q", leaked, dump)
		}
	}
	if err := creds.Close(); err != nil {
		t.Fatal(err)
	}
}
