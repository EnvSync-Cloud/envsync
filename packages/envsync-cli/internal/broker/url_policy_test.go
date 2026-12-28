package broker

import (
	"bufio"
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"log"
	"math/rand"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// recordingInjector records the host and path of every inject call. CONNECT
// must probe path "/", never a path taken from the request line.
type recordingInjector struct {
	mu     sync.Mutex
	paths  []string
	hosts  []string
	result InjectResult
	err    error
	script func(call int, host, path string, query map[string]string) (InjectResult, error)
}

func (r *recordingInjector) Inject(_ context.Context, host, path string, query map[string]string) (InjectResult, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	call := len(r.paths)
	r.paths = append(r.paths, path)
	r.hosts = append(r.hosts, host)
	if r.script != nil {
		return r.script(call, host, path, query)
	}
	return r.result, r.err
}

func (r *recordingInjector) Paths() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]string(nil), r.paths...)
}

func (r *recordingInjector) Hosts() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]string(nil), r.hosts...)
}

type boundAddr string

func (boundAddr) Network() string { return "tcp" }

func (b boundAddr) String() string { return string(b) }

// lockedBuf is the proxy log sink. The handler writes it on the server
// goroutine and the test reads it after the response, so the buffer needs its
// own lock.
type lockedBuf struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *lockedBuf) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *lockedBuf) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func newLoggedProxy(t *testing.T, inj Injector, rt http.RoundTripper) (*Proxy, *lockedBuf) {
	t.Helper()
	var logs lockedBuf
	creds := NewHostCredManager(NewMemoryStore())
	t.Cleanup(func() { _ = creds.Close() })
	return &Proxy{
		Injector:  inj,
		Creds:     creds,
		Transport: rt,
		Log:       log.New(&logs, "", 0),
	}, &logs
}

func forbidSubstrings(t *testing.T, out string, items []string) {
	t.Helper()
	for _, item := range items {
		if item != "" && strings.Contains(out, item) {
			t.Fatalf("output contains %q", item)
		}
	}
}

func emptyResponse(code int) *http.Response {
	return &http.Response{
		StatusCode:    code,
		Status:        fmt.Sprintf("%d %s", code, http.StatusText(code)),
		Proto:         "HTTP/1.1",
		ProtoMajor:    1,
		ProtoMinor:    1,
		Header:        make(http.Header),
		Body:          io.NopCloser(strings.NewReader("")),
		ContentLength: 0,
	}
}

func listenProxy(t *testing.T, p *Proxy) string {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	addr, err := Listen(ctx, "127.0.0.1:0", p)
	if err != nil {
		t.Fatal(err)
	}
	return addr
}

func dialProxy(t *testing.T, addr string) net.Conn {
	t.Helper()
	conn, err := net.Dial("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	return conn
}

// readConnectHeader reads the proxy status line without buffering past it.
// A buffered reader would swallow the first TLS bytes and stall the handshake.
func readConnectHeader(t *testing.T, conn net.Conn) string {
	t.Helper()
	var buf []byte
	tmp := make([]byte, 1)
	for {
		if _, err := io.ReadFull(conn, tmp); err != nil {
			t.Fatalf("reading connect response: %v", err)
		}
		buf = append(buf, tmp[0])
		if bytes.HasSuffix(buf, []byte("\r\n\r\n")) {
			return string(buf)
		}
		if len(buf) > 8192 {
			t.Fatal("connect header too long")
		}
	}
}

func readContentLength(t *testing.T, conn net.Conn, header string) []byte {
	t.Helper()
	length := 0
	for _, line := range strings.Split(header, "\r\n") {
		if strings.HasPrefix(strings.ToLower(line), "content-length:") {
			n, err := strconv.Atoi(strings.TrimSpace(line[len("content-length:"):]))
			if err != nil {
				t.Fatal(err)
			}
			length = n
		}
	}
	if length == 0 {
		return nil
	}
	buf := make([]byte, length)
	if _, err := io.ReadFull(conn, buf); err != nil {
		t.Fatal(err)
	}
	return buf
}

func sendConnect(t *testing.T, conn net.Conn, target string) string {
	t.Helper()
	if _, err := fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", target, target); err != nil {
		t.Fatal(err)
	}
	return readConnectHeader(t, conn)
}

func assertProbeSlash(t *testing.T, inj *recordingInjector) {
	t.Helper()
	paths := inj.Paths()
	if len(paths) == 0 || paths[0] != "/" {
		t.Fatalf("CONNECT probe path = %v, want /", paths)
	}
}

// TestLoginURLRejectsUserinfoAndMetadataHosts locks the merged NEW-5 rule:
// a provider login link is opened only when it is https, has no userinfo, and
// its host is not loopback, link-local, or a cloud metadata address. Equivalent
// spellings (dotted forms, unicode dots, encoded dots) fail closed.
func TestLoginURLRejectsUserinfoAndMetadataHosts(t *testing.T) {
	reject := []struct {
		name string
		link string
	}{
		{"userinfo password", "https://user:pw@accounts.example.com/login"},
		{"userinfo user only", "https://alice@accounts.example.com/login"},
		{"metadata google", "https://metadata.google.internal/computeMetadata/v1/"},
		{"metadata google trailing dot", "https://metadata.google.internal./login"},
		{"metadata goog", "https://metadata.goog/login"},
		{"metadata short", "https://metadata/login"},
		{"instance-data", "https://instance-data/latest/meta-data/"},
		{"alibaba metadata", "https://100.100.100.200/latest/meta-data/"},
		{"aws metadata ipv6", "https://[fd00:ec2::254]/latest/meta-data/"},
		{"loopback v4", "https://127.0.0.1/login"},
		{"loopback v4 trailing dot", "https://127.0.0.1./login"},
		{"loopback v6", "https://[::1]/login"},
		{"localhost", "https://localhost/login"},
		{"link-local metadata", "https://169.254.169.254/latest/meta-data/"},
		{"link-local v6", "https://[fe80::1]/login"},
		{"ipv4 mapped loopback", "https://[::ffff:127.0.0.1]/login"},
		{"nat64 loopback", "https://[64:ff9b::7f00:1]/login"},
		{"6to4 loopback", "https://[2002:7f00:1::]/login"},
		{"ipv4 compatible loopback", "https://[::127.0.0.1]/login"},
		{"decimal loopback", "https://2130706433/login"},
		{"octal loopback", "https://0177.0.0.1/login"},
		{"hex loopback", "https://0x7f000001/login"},
		{"uppercase hex loopback", "https://0x7F.0.0.1/login"},
		{"unspecified", "https://0/login"},
		{"empty host", "https://."},
		{"ideographic dots", "https://127\u30020\u30020\u30021/login"},
		{"halfwidth ideographic dots", "https://127\uFF610\uFF610\uFF611/login"},
		{"superscript 3 loopback", "https://\u00b9\u00b2\u2077.\u2070.\u2070.\u00b3/login"},
		{"fullwidth loopback", "https://\uFF11\uFF12\uFF17\uFF0E\uFF10\uFF0E\uFF10\uFF0E\uFF11/login"},
		{"encoded dots loopback", "https://127%2e0%2e0%2e1/login"},
		{"encoded dots metadata", "https://metadata%2egoogle%2einternal/login"},
	}
	for _, tc := range reject {
		if isHTTPSLoginURL(tc.link) {
			t.Errorf("%s was accepted", tc.name)
		}
		err := (&loginOpener{opened: map[string]bool{}, open: func(string) error {
			t.Errorf("%s was opened", tc.name)
			return nil
		}}).Open(tc.link)
		if !errors.Is(err, errUnsafeLoginLink) {
			t.Errorf("%s Open error = %v", tc.name, err)
		}
	}

	allow := []string{
		"https://accounts.example.com/login",
		"https://1.1.1.1/login",
		"https://10.1.2.3/login",
		"https://[2001:db8::1]/login",
		"https://[64:ff9b::8.8.8.8]/login",
		"https://[2002:0808:0808::]/login",
		// Not an IPv4 literal: five labels, an octet past 255, an empty label,
		// or a number the URL grammar cannot pack into 32 bits. These stay
		// ordinary hostnames.
		"https://1.2.3.4.5/login",
		"https://256.1.2.3/login",
		"https://1.16777216/login",
		"https://1..2.3/login",
		"https://0x.1.2.3/login",
		"https://0xzz/login",
		"https://4294967296/login",
	}
	for _, link := range allow {
		if !isHTTPSLoginURL(link) {
			t.Errorf("isHTTPSLoginURL(%q) = false, want true", link)
		}
	}

	// A colon form that is not an IP is not loopback. url.Parse rejects it
	// before the helper runs; the helper itself must not treat it as unsafe.
	if isUnsafeLoginHost("not:an:ip") {
		t.Fatal("non-IP colon host was classified unsafe")
	}
	if !isUnsafeLoginHost("") || !loginIPUnsafe(nil) {
		t.Fatal("empty host or nil address was allowed")
	}
	if parseBrowserIPv4("127.0.0.1.") == nil || !parseBrowserIPv4("127.0.0.1.").IsLoopback() {
		t.Fatal("trailing-dot IPv4 was not parsed as loopback")
	}
	if embeddedLoginV4(net.IP{1, 2, 3}) != nil {
		t.Fatal("short address was treated as embedded IPv4")
	}
	if loginHost("https://accounts.example.com/\x00") != "" {
		t.Fatal("unparseable login link produced a log host")
	}
	if got := loginHost("https://user:pw@accounts.example.com/login?state=oauth-state-7f3d"); got != "accounts.example.com" {
		t.Fatal("loginHost did not keep the host only")
	}

	// Fixed seed so the 30-URL sample is the same on every run. Each third of
	// the loop is one class: userinfo, dot hosts, or encoded dots.
	const generated = 30
	userinfos := []string{"user:pw", "alice", "oauth-user:token"}
	publicHosts := []string{"accounts.example.com", "1.1.1.1", "apps.example"}
	dotHosts := []string{
		"127.0.0.1",
		"127.0.0.1.",
		"127.1",
		"0x7f.0.0.1",
		"0177.0.0.1",
		"2130706433",
		"localhost.",
		"app.localhost",
		"metadata.google.internal.",
		"metadata.goog",
		"instance-data",
		"169.254.169.254",
		"127\u30020\u30020\u30021",
		"127\uFF610\uFF610\uFF611",
		"\u00b9\u00b2\u2077.\u2070.\u2070.\u00b3",
		"\uFF11\uFF12\uFF17\uFF0E\uFF10\uFF0E\uFF10\uFF0E\uFF11",
	}
	encodedHosts := []string{
		"127%2e0%2e0%2e1",
		"127%2E0%2E0%2E1",
		"0177%2e0%2e0%2e1",
		"metadata%2egoogle%2einternal",
		"localhost%2e",
		"example%2ecom",
		"1%2e1%2e1%2e1",
		"0x7f%2e0%2e0%2e1",
	}
	rng := rand.New(rand.NewSource(178))
	saw := map[string]int{}
	for i := 0; i < generated; i++ {
		kind := []string{"userinfo", "dot", "encoded"}[i%3]
		var link string
		switch kind {
		case "userinfo":
			link = "https://" + userinfos[rng.Intn(len(userinfos))] + "@" + publicHosts[rng.Intn(len(publicHosts))] + "/login?n=" + strconv.Itoa(rng.Intn(1000))
		case "dot":
			link = "https://" + dotHosts[rng.Intn(len(dotHosts))] + "/login"
		default:
			link = "https://" + encodedHosts[rng.Intn(len(encodedHosts))] + "/login?state=" + strconv.Itoa(i)
		}
		saw[kind]++
		if isHTTPSLoginURL(link) {
			t.Errorf("generated %s URL %d was accepted", kind, i)
		}
		err := (&loginOpener{
			opened: map[string]bool{},
			open: func(string) error {
				t.Errorf("generated %s URL %d was opened", kind, i)
				return nil
			},
		}).Open(link)
		if !errors.Is(err, errUnsafeLoginLink) {
			t.Errorf("generated %s URL %d error = %v", kind, i, err)
		}
	}
	if saw["userinfo"] != 10 || saw["dot"] != 10 || saw["encoded"] != 10 {
		t.Fatalf("loop coverage = %v, want 10 userinfo, 10 dot hosts, and 10 encoded dots", saw)
	}
}

// TestLoginLogLineIsHostOnly is the failure-output proof: the open failure
// names the host and nothing from the query, the OAuth state, or a credential.
func TestLoginLogLineIsHostOnly(t *testing.T) {
	const state = "oauth-state-7f3d"
	const secret = "super-secret-credential"
	link := "https://accounts.example.com/o/oauth2/auth?client_id=app&state=" + state + "&token=" + secret + "&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcb"
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/start") {
			_, _ = w.Write([]byte(`{"authorize_url":` + strconv.Quote(link) + `}`))
			return
		}
		_, _ = w.Write([]byte(`{"integrations":[{"id":"int-1","name":"GitHub","status":"pending_auth"}]}`))
	}))
	defer api.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	opens := 0
	var stderr strings.Builder
	s := Session{
		Access:  "research-tooling",
		BaseURL: api.URL,
		Token:   "session-token",
		Stderr:  &stderr,
		openLink: func(got string) error {
			opens++
			if !strings.Contains(got, state) || !strings.Contains(got, secret) || !strings.Contains(got, "?") {
				t.Error("opener was not given the provider link")
			}
			cancel()
			return errors.New("launch failed")
		},
	}
	client := &Client{BaseURL: api.URL, Token: "session-token"}
	if err := s.waitForOAuth(ctx, client); err == nil {
		t.Fatal("the wait must end when the login context is cancelled")
	}
	if opens != 1 {
		t.Fatalf("open attempts = %d, want 1", opens)
	}
	out := stderr.String()
	if !strings.Contains(out, "provider login required: accounts.example.com") {
		t.Fatal("log line dropped the host")
	}
	if !strings.Contains(out, "could not open the provider login page for accounts.example.com: launch failed") {
		t.Fatal("failure line dropped the host")
	}
	forbidSubstrings(t, out, []string{
		secret,
		state,
		"client_id",
		"redirect_uri",
		"https://",
		"://",
		"?",
		"/o/oauth2",
		"token=",
		"user:pw",
	})
}

// TestInjectedQueryKeepsNamedKeysWhenValuesMatch locks the NEW-5 cache rule:
// a key named in injected_query_keys is kept even when its value equals the
// request's own value. An echoed caller key is not. With no name list, only
// values that differ from the request survive.
func TestInjectedQueryKeepsNamedKeysWhenValuesMatch(t *testing.T) {
	request := map[string]string{"api_key": "echo-me", "sig": "same", "first": "1"}
	response := map[string]string{"api_key": "echo-me", "sig": "same", "first": "1", "extra": "x"}
	got := injectedQuery(request, response, []string{"api_key", "sig"})
	want := map[string]string{"api_key": "echo-me", "sig": "same"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("named keys whose values match were not kept: got %#v", got)
	}

	legacy := injectedQuery(request, response, nil)
	if !reflect.DeepEqual(legacy, map[string]string{"extra": "x"}) {
		t.Fatalf("unlisted echo diff = %#v, want the added key only", legacy)
	}
	changed := injectedQuery(
		map[string]string{"api_key": "old"},
		map[string]string{"api_key": "new"},
		nil,
	)
	if !reflect.DeepEqual(changed, map[string]string{"api_key": "new"}) {
		t.Fatalf("unlisted changed value = %#v", changed)
	}

	var mu sync.Mutex
	var queries []url.Values
	proxy := &Proxy{
		Injector: equalValueInjector{},
		Creds:    NewHostCredManager(NewMemoryStore()),
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			mu.Lock()
			queries = append(queries, req.URL.Query())
			mu.Unlock()
			return emptyResponse(http.StatusNoContent), nil
		}),
	}
	t.Cleanup(func() { _ = proxy.Creds.Close() })
	server := httptest.NewServer(proxy)
	defer server.Close()
	for _, target := range []string{"/data?first=1&api_key=echo-me", "/data?second=2"} {
		res, err := http.Get(server.URL + target)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusNoContent {
			t.Fatalf("status %d", res.StatusCode)
		}
	}
	mu.Lock()
	defer mu.Unlock()
	if len(queries) != 2 {
		t.Fatalf("upstream saw %d requests, want 2", len(queries))
	}
	if queries[1].Get("api_key") != "echo-me" {
		t.Fatal("cached inject dropped the named api_key whose value matches the request")
	}
	if queries[1].Get("first") != "" {
		t.Fatal("cached inject replayed the previous request query")
	}
	if queries[1].Get("second") != "2" {
		t.Fatal("second request lost its own query")
	}
}

// TestProxyConnectProbeUsesSlash checks that a CONNECT asks the access tree
// about path "/" and that the failure text never echoes a query or credential.
func TestProxyConnectProbeUsesSlash(t *testing.T) {
	const state = "oauth-state-7f3d"
	const secret = "super-secret-credential"

	t.Run("tunnel", func(t *testing.T) {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { ln.Close() })
		go func() {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			defer c.Close()
			_ = c.SetDeadline(time.Now().Add(5 * time.Second))
			buf := make([]byte, 4)
			_, _ = io.ReadFull(c, buf)
			_, _ = c.Write([]byte("pong"))
		}()

		inj := &recordingInjector{}
		proxy, logs := newLoggedProxy(t, inj, nil)
		conn := dialProxy(t, listenProxy(t, proxy))
		status := sendConnect(t, conn, ln.Addr().String())
		if !strings.Contains(status, "200") {
			t.Fatalf("connect status = %q", status)
		}
		if _, err := conn.Write([]byte("ping")); err != nil {
			t.Fatal(err)
		}
		buf := make([]byte, 4)
		if _, err := io.ReadFull(conn, buf); err != nil || string(buf) != "pong" {
			t.Fatalf("tunnel read %q err=%v", buf, err)
		}
		assertProbeSlash(t, inj)
		hosts := inj.Hosts()
		if len(hosts) != 1 || hosts[0] != "127.0.0.1" {
			t.Fatalf("probe host = %v, want 127.0.0.1", hosts)
		}
		out := logs.String()
		if !strings.Contains(out, "host=127.0.0.1") || !strings.Contains(out, "decision=tunnel") {
			t.Fatal("tunnel log dropped the host or the decision")
		}
		if strings.Contains(out, ln.Addr().String()) {
			t.Fatal("tunnel log included the host:port target")
		}
	})

	t.Run("tunnel dial error", func(t *testing.T) {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		target := ln.Addr().String()
		ln.Close()
		inj := &recordingInjector{}
		proxy, logs := newLoggedProxy(t, inj, nil)
		conn := dialProxy(t, listenProxy(t, proxy))
		status := sendConnect(t, conn, target)
		// The 502 is flushed before the log line, and the client conn closes
		// only after that write. Drain so the assertion sees the log.
		_, _ = io.Copy(io.Discard, conn)
		if !strings.Contains(status, "502") {
			t.Fatalf("connect status = %q, want 502", status)
		}
		assertProbeSlash(t, inj)
		out := logs.String()
		if !strings.Contains(out, "host=127.0.0.1") || !strings.Contains(out, "decision=error") {
			t.Fatal("dial failure log dropped the host or the error decision")
		}
		forbidSubstrings(t, out, []string{state, secret, "?", "token="})
	})

	t.Run("mitm", func(t *testing.T) {
		ca, err := NewAuthority()
		if err != nil {
			t.Fatal(err)
		}
		var seen sync.Mutex
		var gotHeader, gotKey, gotState, gotToken string
		inj := &recordingInjector{script: func(_ int, host, path string, query map[string]string) (InjectResult, error) {
			next := map[string]string{}
			for name, value := range query {
				next[name] = value
			}
			if next["api_key"] == "" {
				next["api_key"] = "echo-me"
			}
			return InjectResult{
				Matched:           true,
				MITM:              true,
				Integration:       "Pinger",
				Headers:           map[string]string{"X-Token": "hdr-secret"},
				Query:             next,
				InjectedQueryKeys: []string{"api_key"},
			}, nil
		}}
		proxy, logs := newLoggedProxy(t, inj, roundTripFunc(func(req *http.Request) (*http.Response, error) {
			seen.Lock()
			gotHeader = req.Header.Get("X-Token")
			gotKey = req.URL.Query().Get("api_key")
			gotState = req.URL.Query().Get("state")
			gotToken = req.URL.Query().Get("token")
			seen.Unlock()
			return emptyResponse(http.StatusNoContent), nil
		}))
		proxy.CA = ca
		conn := dialProxy(t, listenProxy(t, proxy))
		status := sendConnect(t, conn, "apps.example:443")
		if !strings.Contains(status, "200") {
			t.Fatalf("connect status = %q", status)
		}
		pool := x509.NewCertPool()
		if !pool.AppendCertsFromPEM(ca.PEM()) {
			t.Fatal("broker CA pem was rejected")
		}
		tlsConn := tls.Client(conn, &tls.Config{ServerName: "apps.example", RootCAs: pool, NextProtos: []string{"http/1.1"}})
		defer tlsConn.Close()
		if err := tlsConn.Handshake(); err != nil {
			t.Fatal(err)
		}
		req, err := http.NewRequest(http.MethodGet, "https://apps.example/user?first=1&api_key=echo-me&state="+state+"&token="+secret, nil)
		if err != nil {
			t.Fatal(err)
		}
		if err := req.Write(tlsConn); err != nil {
			t.Fatal(err)
		}
		resp, err := http.ReadResponse(bufio.NewReader(tlsConn), req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusNoContent {
			t.Fatalf("mitm status %d", resp.StatusCode)
		}
		assertProbeSlash(t, inj)
		paths := inj.Paths()
		if len(paths) < 2 || paths[1] != "/user" {
			t.Fatalf("mitm paths = %v, want / then /user", paths)
		}
		seen.Lock()
		header, key, gotQueryState, token := gotHeader, gotKey, gotState, gotToken
		seen.Unlock()
		if header != "hdr-secret" || key != "echo-me" {
			t.Fatal("mitm did not apply the named injected key")
		}
		if gotQueryState != state || token != secret {
			t.Fatal("mitm dropped the caller's own query")
		}
		out := logs.String()
		if !strings.Contains(out, "host=apps.example") || !strings.Contains(out, "decision=inject") {
			t.Fatal("mitm log dropped the host or the inject decision")
		}
		forbidSubstrings(t, out, []string{secret, state, "echo-me", "hdr-secret", "?", "token=", "api_key"})
	})

	t.Run("mitm without ca", func(t *testing.T) {
		inj := &recordingInjector{result: InjectResult{MITM: true}}
		proxy, _ := newLoggedProxy(t, inj, nil)
		conn := dialProxy(t, listenProxy(t, proxy))
		status := sendConnect(t, conn, "apps.example:443")
		if !strings.Contains(status, "502") {
			t.Fatalf("connect status = %q, want 502", status)
		}
		assertProbeSlash(t, inj)
	})

	t.Run("mitm handshake failure", func(t *testing.T) {
		ca, err := NewAuthority()
		if err != nil {
			t.Fatal(err)
		}
		inj := &recordingInjector{result: InjectResult{MITM: true}}
		proxy, _ := newLoggedProxy(t, inj, nil)
		proxy.CA = ca
		conn := dialProxy(t, listenProxy(t, proxy))
		status := sendConnect(t, conn, "apps.example:443")
		if !strings.Contains(status, "200") {
			t.Fatalf("connect status = %q", status)
		}
		if _, err := conn.Write([]byte("not-tls")); err != nil {
			t.Fatal(err)
		}
		_, _ = io.Copy(io.Discard, conn)
		assertProbeSlash(t, inj)
	})

	t.Run("mitm lookup error", func(t *testing.T) {
		ca, err := NewAuthority()
		if err != nil {
			t.Fatal(err)
		}
		inj := &recordingInjector{script: func(call int, host, path string, query map[string]string) (InjectResult, error) {
			if call == 0 {
				return InjectResult{MITM: true}, nil
			}
			return InjectResult{}, errors.New("tree down")
		}}
		proxy, logs := newLoggedProxy(t, inj, nil)
		proxy.CA = ca
		tlsConn := mitmClient(t, proxy, ca)
		req, err := http.NewRequest(http.MethodGet, "https://apps.example/user?token="+secret+"&state="+state, nil)
		if err != nil {
			t.Fatal(err)
		}
		if err := req.Write(tlsConn); err != nil {
			t.Fatal(err)
		}
		resp, err := http.ReadResponse(bufio.NewReader(tlsConn), req)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode != http.StatusBadGateway {
			t.Fatalf("status %d", resp.StatusCode)
		}
		assertProbeSlash(t, inj)
		forbidSubstrings(t, logs.String()+string(body), []string{secret, state, "token=", "?"})
	})

	t.Run("mitm upstream error", func(t *testing.T) {
		ca, err := NewAuthority()
		if err != nil {
			t.Fatal(err)
		}
		inj := &recordingInjector{result: InjectResult{MITM: true, Integration: "Pinger"}}
		proxy, logs := newLoggedProxy(t, inj, roundTripFunc(func(*http.Request) (*http.Response, error) {
			return nil, errors.New("dial failed")
		}))
		proxy.CA = ca
		tlsConn := mitmClient(t, proxy, ca)
		req, err := http.NewRequest(http.MethodGet, "https://apps.example/user?token="+secret, nil)
		if err != nil {
			t.Fatal(err)
		}
		if err := req.Write(tlsConn); err != nil {
			t.Fatal(err)
		}
		resp, err := http.ReadResponse(bufio.NewReader(tlsConn), req)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode != http.StatusBadGateway {
			t.Fatalf("status %d", resp.StatusCode)
		}
		out := logs.String() + string(body)
		if !strings.Contains(logs.String(), "decision=tunnel") {
			t.Fatal("unmatched mitm log dropped the tunnel decision")
		}
		forbidSubstrings(t, out, []string{secret, "token=", "dial failed"})
	})

	t.Run("mitm pending auth skips inject", func(t *testing.T) {
		ca, err := NewAuthority()
		if err != nil {
			t.Fatal(err)
		}
		var seen sync.Mutex
		var gotHeader string
		inj := &recordingInjector{result: InjectResult{
			Matched:     true,
			MITM:        true,
			PendingAuth: true,
			Integration: "GitHub",
			Headers:     map[string]string{"X-Token": "hdr-secret"},
		}}
		proxy, logs := newLoggedProxy(t, inj, roundTripFunc(func(req *http.Request) (*http.Response, error) {
			seen.Lock()
			gotHeader = req.Header.Get("X-Token")
			seen.Unlock()
			return emptyResponse(http.StatusNoContent), nil
		}))
		proxy.CA = ca
		tlsConn := mitmClient(t, proxy, ca)
		req, err := http.NewRequest(http.MethodGet, "https://apps.example/user?token="+secret, nil)
		if err != nil {
			t.Fatal(err)
		}
		if err := req.Write(tlsConn); err != nil {
			t.Fatal(err)
		}
		resp, err := http.ReadResponse(bufio.NewReader(tlsConn), req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusNoContent {
			t.Fatalf("status %d", resp.StatusCode)
		}
		seen.Lock()
		header := gotHeader
		seen.Unlock()
		if header != "" {
			t.Fatal("pending auth still injected a header")
		}
		out := logs.String()
		if !strings.Contains(out, "decision=tunnel") {
			t.Fatal("pending auth was logged as an inject")
		}
		forbidSubstrings(t, out, []string{secret, "hdr-secret", "token="})
	})

	t.Run("lookup error", func(t *testing.T) {
		inj := &recordingInjector{err: errors.New("tree down")}
		proxy, _ := newLoggedProxy(t, inj, nil)
		conn := dialProxy(t, listenProxy(t, proxy))
		status := sendConnect(t, conn, "apps.example:443")
		rest := readContentLength(t, conn, status)
		out := status + string(rest)
		if !strings.Contains(out, "502") || !strings.Contains(out, "access tree lookup failed") {
			t.Fatal("lookup failure status did not fail closed")
		}
		assertProbeSlash(t, inj)
		forbidSubstrings(t, out, []string{secret, state, "tree down"})
	})

	t.Run("cannot hijack", func(t *testing.T) {
		inj := &recordingInjector{}
		proxy, _ := newLoggedProxy(t, inj, nil)
		req := httptest.NewRequest(http.MethodConnect, "http://apps.example:443", nil)
		req.Host = "apps.example:443"
		req.URL.RawQuery = "state=" + state + "&token=" + secret
		rr := httptest.NewRecorder()
		proxy.ServeHTTP(rr, req)
		if rr.Code != http.StatusInternalServerError {
			t.Fatalf("status %d, want 500", rr.Code)
		}
		assertProbeSlash(t, inj)
		forbidSubstrings(t, rr.Body.String(), []string{secret, state, "token="})
	})

	t.Run("hijack error", func(t *testing.T) {
		inj := &recordingInjector{}
		proxy, _ := newLoggedProxy(t, inj, nil)
		req := httptest.NewRequest(http.MethodConnect, "http://apps.example:443", nil)
		req.Host = "apps.example:443"
		proxy.ServeHTTP(hijackFail{}, req)
		assertProbeSlash(t, inj)
	})
}

type hijackFail struct{}

func (hijackFail) Header() http.Header { return http.Header{} }

func (hijackFail) Write(b []byte) (int, error) { return len(b), nil }

func (hijackFail) WriteHeader(int) {}

func (hijackFail) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	return nil, nil, errors.New("hijack failed")
}

func mitmClient(t *testing.T, proxy *Proxy, ca *Authority) *tls.Conn {
	t.Helper()
	conn := dialProxy(t, listenProxy(t, proxy))
	status := sendConnect(t, conn, "apps.example:443")
	if !strings.Contains(status, "200") {
		t.Fatalf("connect status = %q", status)
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(ca.PEM()) {
		t.Fatal("broker CA pem was rejected")
	}
	tlsConn := tls.Client(conn, &tls.Config{ServerName: "apps.example", RootCAs: pool, NextProtos: []string{"http/1.1"}})
	t.Cleanup(func() { tlsConn.Close() })
	if err := tlsConn.Handshake(); err != nil {
		t.Fatal(err)
	}
	return tlsConn
}

// TestProxyFailureOutputOmitsQuery covers the plain HTTP proxy paths whose
// failure text must stay on the host: lookup errors, pending auth, a bad
// method, and an upstream failure.
func TestProxyFailureOutputOmitsQuery(t *testing.T) {
	const state = "oauth-state-7f3d"
	const secret = "super-secret-credential"
	query := "state=" + state + "&token=" + secret

	t.Run("empty path and default transport", func(t *testing.T) {
		up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Query().Get("token") != secret {
				t.Errorf("upstream lost the caller query")
			}
			w.WriteHeader(http.StatusNoContent)
		}))
		defer up.Close()
		inj := &recordingInjector{}
		proxy, logs := newLoggedProxy(t, inj, nil)
		req := httptest.NewRequest(http.MethodGet, up.URL+"/health?"+query, nil)
		req.URL.Path = ""
		rr := httptest.NewRecorder()
		proxy.ServeHTTP(rr, req)
		if rr.Code != http.StatusNoContent {
			t.Fatalf("status %d", rr.Code)
		}
		paths := inj.Paths()
		if len(paths) != 1 || paths[0] != "/" {
			t.Fatalf("empty path probe = %v, want /", paths)
		}
		forbidSubstrings(t, logs.String(), []string{secret, state, "token=", "?"})
	})

	t.Run("lookup error", func(t *testing.T) {
		inj := &recordingInjector{err: errors.New("tree down")}
		proxy, logs := newLoggedProxy(t, inj, roundTripFunc(func(*http.Request) (*http.Response, error) {
			t.Fatal("upstream was called after a lookup error")
			return nil, errors.New("unused")
		}))
		req := httptest.NewRequest(http.MethodGet, "http://api.example/data?"+query, nil)
		rr := httptest.NewRecorder()
		proxy.ServeHTTP(rr, req)
		if rr.Code != http.StatusBadGateway {
			t.Fatalf("status %d", rr.Code)
		}
		out := logs.String() + rr.Body.String()
		if !strings.Contains(logs.String(), "host=api.example") || !strings.Contains(logs.String(), "decision=error") {
			t.Fatal("lookup error log dropped the host")
		}
		forbidSubstrings(t, out, []string{secret, state, "token=", "?", "tree down"})
	})

	t.Run("pending auth", func(t *testing.T) {
		inj := &recordingInjector{result: InjectResult{PendingAuth: true, Integration: "GitHub"}}
		proxy, logs := newLoggedProxy(t, inj, nil)
		req := httptest.NewRequest(http.MethodGet, "http://api.example/data?"+query, nil)
		rr := httptest.NewRecorder()
		proxy.ServeHTTP(rr, req)
		if rr.Code != http.StatusBadGateway {
			t.Fatalf("status %d", rr.Code)
		}
		out := logs.String() + rr.Body.String()
		if !strings.Contains(out, "provider login is required") || !strings.Contains(logs.String(), "decision=pending_auth") {
			t.Fatal("pending auth was not fail-closed")
		}
		forbidSubstrings(t, out, []string{secret, state, "token=", "?"})
	})

	t.Run("bad method", func(t *testing.T) {
		inj := &recordingInjector{}
		proxy, logs := newLoggedProxy(t, inj, roundTripFunc(func(*http.Request) (*http.Response, error) {
			t.Fatal("upstream was called for a bad method")
			return nil, errors.New("unused")
		}))
		req := httptest.NewRequest(http.MethodGet, "http://api.example/data?"+query, nil)
		req.Method = "BAD METHOD"
		rr := httptest.NewRecorder()
		proxy.ServeHTTP(rr, req)
		if rr.Code != http.StatusBadGateway || !strings.Contains(rr.Body.String(), "bad request") {
			t.Fatalf("status %d body %q", rr.Code, rr.Body.String())
		}
		forbidSubstrings(t, logs.String()+rr.Body.String(), []string{secret, state, "token="})
	})

	t.Run("upstream error", func(t *testing.T) {
		inj := &recordingInjector{}
		proxy, logs := newLoggedProxy(t, inj, roundTripFunc(func(*http.Request) (*http.Response, error) {
			return nil, errors.New("dial failed")
		}))
		req := httptest.NewRequest(http.MethodGet, "http://api.example/data?"+query, nil)
		rr := httptest.NewRecorder()
		proxy.ServeHTTP(rr, req)
		if rr.Code != http.StatusBadGateway || !strings.Contains(rr.Body.String(), "upstream failed") {
			t.Fatalf("status %d body %q", rr.Code, rr.Body.String())
		}
		forbidSubstrings(t, logs.String()+rr.Body.String(), []string{secret, state, "dial failed", "token="})
	})

	if hostOnly("  API.Example.COM:443 ") != "api.example.com" {
		t.Fatal("hostOnly did not keep the hostname")
	}
	if hostOnly("bad%2ehost:443") != "bad%2ehost" {
		t.Fatal("hostOnly did not split an unparsed host:port")
	}
	if hostOnly("not a host") != "not a host" || hostOnly("") != "" || hostOnly(":443") != "" {
		t.Fatal("hostOnly fallback changed an unparsed value")
	}
}

// TestListenRejectsNonLoopback refuses any proxy bind that is not loopback,
// including a missing port, and still accepts the loopback default.
func TestListenRejectsNonLoopback(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	rejected := []string{
		"0.0.0.0:13337",
		"192.0.2.10:13337",
		":13337",
		"example.com:13337",
		"127.0.0.1",
		"[::1]",
		"127.0.0.1:",
	}
	for _, addr := range rejected {
		if got, err := Listen(ctx, addr, &Proxy{}); err == nil {
			t.Fatalf("Listen(%q) bound %q", addr, got)
		}
	}
	for _, addr := range []string{"", "127.0.0.1:0", "localhost:0", "[::1]:0"} {
		got, err := Listen(ctx, addr, &Proxy{})
		if err != nil {
			t.Fatalf("Listen(%q) refused loopback: %v", addr, err)
		}
		if err := checkBoundLoopback(boundAddr(got)); err != nil {
			t.Fatalf("bound %q from %q: %v", got, addr, err)
		}
	}
	if got, err := Listen(ctx, "127.0.0.1:99999", &Proxy{}); err == nil {
		t.Fatalf("Listen on an invalid port bound %q", got)
	}
	if err := checkLoopbackAddr("127.0.0.1"); err == nil || !strings.Contains(err.Error(), "host:port") {
		t.Fatal("missing port was not refused")
	}
	if err := checkBoundLoopback(boundAddr("192.0.2.10:80")); err == nil || !strings.Contains(err.Error(), "loopback") {
		t.Fatal("non-loopback bound address was accepted")
	}
	if err := checkBoundLoopback(boundAddr("nope")); err == nil {
		t.Fatal("bound address without a port was accepted")
	}
	if err := checkBoundLoopback(boundAddr("127.0.0.1:9")); err != nil {
		t.Fatal(err)
	}
}
