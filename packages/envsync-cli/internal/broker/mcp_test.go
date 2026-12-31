package broker

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

const mcpUpstreamSecret = "mcp-upstream-secret-4f91"

func withLoopbackMCP(t *testing.T) {
	t.Helper()
	SetAllowLoopbackUpstreamForTests(true)
	t.Cleanup(func() { SetAllowLoopbackUpstreamForTests(false) })
}

func readMcpConfig(t *testing.T, path string) mcpServersFile {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var file mcpServersFile
	if err := json.Unmarshal(raw, &file); err != nil {
		t.Fatal(err)
	}
	return file
}

func TestRewriteSSERewritesEndpointEvent(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	loop := &mcpLoopback{listener: ln, advertised: map[string]string{}}
	stream, err := url.Parse("http://mcp.example/sse")
	if err != nil {
		t.Fatal(err)
	}
	var out strings.Builder
	if err := loop.rewriteSSE(&out, strings.NewReader("event: endpoint\ndata: /messages\n\n"), stream); err != nil {
		t.Fatal(err)
	}
	text := out.String()
	want := "http://" + ln.Addr().String() + "/messages"
	if !strings.Contains(text, "event: endpoint") || !strings.Contains(text, want) {
		t.Fatalf("sse = %q", text)
	}
	if strings.Contains(text, "mcp.example") {
		t.Fatal("upstream origin leaked into rewritten sse")
	}
}

func TestMcpRuntimeStreamableHTTPInjectsCredentialAndRequiresSessionAuth(t *testing.T) {
	withLoopbackMCP(t)
	var mu sync.Mutex
	var seenAuth string
	var seenPath string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seenAuth = r.Header.Get("Authorization")
		seenPath = r.URL.Path
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer upstream.Close()

	runtime, err := StartMcpRuntime(context.Background(), []McpConnector{{
		ID:        "lin-1",
		Name:      "Linear",
		URL:       upstream.URL + "/mcp",
		Transport: "streamable-http",
		Headers:   map[string]string{"Authorization": "Bearer " + mcpUpstreamSecret},
	}})
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()

	info, err := os.Stat(runtime.ConfigPath())
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mcp config mode = %o", info.Mode().Perm())
	}
	file := readMcpConfig(t, runtime.ConfigPath())
	raw, _ := os.ReadFile(runtime.ConfigPath())
	if strings.Contains(string(raw), mcpUpstreamSecret) {
		t.Fatal("upstream secret leaked into mcpServers file")
	}
	entry := file.McpServers["Linear"]
	if entry.URL == "" || !strings.HasPrefix(entry.URL, "http://127.0.0.1:") {
		t.Fatalf("loopback url = %q", entry.URL)
	}
	sessionToken := strings.TrimPrefix(entry.Headers["Authorization"], "Bearer ")
	if sessionToken == "" || sessionToken == mcpUpstreamSecret {
		t.Fatal("session credential missing")
	}

	unauth, err := http.Post(entry.URL, "application/json", strings.NewReader(`{"jsonrpc":"2.0"}`))
	if err != nil {
		t.Fatal(err)
	}
	unauth.Body.Close()
	if unauth.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated status = %d", unauth.StatusCode)
	}

	req, err := http.NewRequest(http.MethodPost, entry.URL, strings.NewReader(`{"jsonrpc":"2.0"}`))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+sessionToken)
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != http.StatusOK || !strings.Contains(string(body), `"ok":true`) {
		t.Fatalf("status=%d body=%s", res.StatusCode, body)
	}
	mu.Lock()
	defer mu.Unlock()
	if seenAuth != "Bearer "+mcpUpstreamSecret {
		t.Fatalf("upstream auth = %q", seenAuth)
	}
	if seenPath != "/mcp" {
		t.Fatalf("upstream path = %q", seenPath)
	}
}

func TestMcpRuntimeSSERewritesSameOriginEndpointAndRejectsUnknown(t *testing.T) {
	withLoopbackMCP(t)
	var mu sync.Mutex
	posts := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+mcpUpstreamSecret {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.Method == http.MethodGet {
			flusher, ok := w.(http.Flusher)
			if !ok {
				t.Error("upstream is not flushable")
				return
			}
			w.Header().Set("Content-Type", "text/event-stream")
			w.Header().Set("Cache-Control", "no-cache")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, "event: endpoint\ndata: /messages\n\n")
			flusher.Flush()
			<-r.Context().Done()
			return
		}
		mu.Lock()
		posts++
		mu.Unlock()
		if r.URL.Path != "/messages" {
			t.Errorf("message path = %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"posted":true}`))
	}))
	defer upstream.Close()

	runtime, err := StartMcpRuntime(context.Background(), []McpConnector{{
		ID:        "sse-1",
		Name:      "SSE",
		URL:       upstream.URL + "/sse",
		Transport: "sse",
		Headers:   map[string]string{"Authorization": "Bearer " + mcpUpstreamSecret},
	}})
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	entry := readMcpConfig(t, runtime.ConfigPath()).McpServers["SSE"]
	token := strings.TrimPrefix(entry.Headers["Authorization"], "Bearer ")

	req, err := http.NewRequest(http.MethodGet, entry.URL, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("sse status = %d", res.StatusCode)
	}
	text, err := readSSEEvent(res.Body, 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(text, "event: endpoint") {
		t.Fatalf("sse = %q", text)
	}
	if strings.Contains(text, upstream.URL) {
		t.Fatal("sse advertised the upstream origin")
	}
	endpoint := ""
	for _, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(line, "data:") {
			endpoint = strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		}
	}
	if !strings.HasPrefix(endpoint, "http://127.0.0.1:") || !strings.Contains(endpoint, "/messages") {
		t.Fatalf("rewritten endpoint = %q", endpoint)
	}

	post, err := http.NewRequest(http.MethodPost, endpoint, strings.NewReader(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	post.Header.Set("Authorization", "Bearer "+token)
	posted, err := http.DefaultClient.Do(post)
	if err != nil {
		t.Fatal(err)
	}
	posted.Body.Close()
	if posted.StatusCode != http.StatusOK {
		t.Fatalf("advertised post status = %d", posted.StatusCode)
	}

	unknown, err := http.NewRequest(http.MethodPost, strings.TrimSuffix(entry.URL, "/sse")+"/other", strings.NewReader(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	unknown.Header.Set("Authorization", "Bearer "+token)
	blocked, err := http.DefaultClient.Do(unknown)
	if err != nil {
		t.Fatal(err)
	}
	blocked.Body.Close()
	if blocked.StatusCode != http.StatusForbidden {
		t.Fatalf("unknown endpoint status = %d", blocked.StatusCode)
	}
	mu.Lock()
	defer mu.Unlock()
	if posts != 1 {
		t.Fatalf("upstream posts = %d", posts)
	}
}

func readSSEEvent(body io.Reader, timeout time.Duration) (string, error) {
	reader := bufio.NewReader(body)
	done := make(chan struct {
		text string
		err  error
	}, 1)
	go func() {
		var buf strings.Builder
		for {
			line, err := reader.ReadString('\n')
			buf.WriteString(line)
			if strings.Contains(buf.String(), "\n\n") {
				done <- struct {
					text string
					err  error
				}{text: buf.String()}
				return
			}
			if err != nil {
				done <- struct {
					text string
					err  error
				}{text: buf.String(), err: err}
				return
			}
		}
	}()
	select {
	case result := <-done:
		return result.text, result.err
	case <-time.After(timeout):
		return "", context.DeadlineExceeded
	}
}

func TestMcpRuntimeCrossOriginRedirectFailsClosed(t *testing.T) {
	withLoopbackMCP(t)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Location", "https://evil.example/steal")
		w.WriteHeader(http.StatusFound)
	}))
	defer upstream.Close()
	runtime, err := StartMcpRuntime(context.Background(), []McpConnector{{
		ID:        "redir",
		Name:      "Redirect",
		URL:       upstream.URL + "/mcp",
		Transport: "streamable-http",
		Headers:   map[string]string{"Authorization": "Bearer " + mcpUpstreamSecret},
	}})
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	entry := readMcpConfig(t, runtime.ConfigPath()).McpServers["Redirect"]
	req, err := http.NewRequest(http.MethodPost, entry.URL, strings.NewReader(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", entry.Headers["Authorization"])
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusBadGateway {
		t.Fatalf("cross-origin redirect status = %d", res.StatusCode)
	}
}

func TestMcpRuntimeRejectsPrivateUpstream(t *testing.T) {
	SetAllowLoopbackUpstreamForTests(false)
	t.Cleanup(func() { SetAllowLoopbackUpstreamForTests(false) })
	cases := []string{
		"https://127.0.0.1/mcp",
		"https://192.0.0.170/mcp",
		"https://[2002:7f00:1::]/mcp",
		"https://[64:ff9b::7f00:1]/mcp",
		"https://[::169.254.169.254]/mcp",
	}
	for _, raw := range cases {
		_, err := StartMcpRuntime(context.Background(), []McpConnector{{
			ID:  "bad",
			URL: raw,
		}})
		if err == nil {
			t.Fatalf("unsafe upstream was accepted: %s", raw)
		}
	}
}

func TestMcpRuntimeSSEKeepsQueryAuthOnAdvertisedEndpoint(t *testing.T) {
	withLoopbackMCP(t)
	const querySecret = "sse-query-secret-91ab"
	var gotQuery url.Values
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			flusher, ok := w.(http.Flusher)
			if !ok {
				t.Error("upstream is not flushable")
				return
			}
			w.Header().Set("Content-Type", "text/event-stream")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, "event: endpoint\ndata: /messages?session=abc\n\n")
			flusher.Flush()
			<-r.Context().Done()
			return
		}
		gotQuery = r.URL.Query()
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"posted":true}`))
	}))
	defer upstream.Close()

	runtime, err := StartMcpRuntime(context.Background(), []McpConnector{{
		ID:        "sse-query",
		Name:      "SSE Query",
		URL:       upstream.URL + "/sse",
		Transport: "sse",
		Query:     map[string]string{"api_key": querySecret},
	}})
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	entry := readMcpConfig(t, runtime.ConfigPath()).McpServers["SSE Query"]
	token := strings.TrimPrefix(entry.Headers["Authorization"], "Bearer ")

	req, err := http.NewRequest(http.MethodGet, entry.URL, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	text, err := readSSEEvent(res.Body, 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	endpoint := ""
	for _, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(line, "data:") {
			endpoint = strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		}
	}
	post, err := http.NewRequest(http.MethodPost, endpoint, strings.NewReader(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	post.Header.Set("Authorization", "Bearer "+token)
	posted, err := http.DefaultClient.Do(post)
	if err != nil {
		t.Fatal(err)
	}
	posted.Body.Close()
	if posted.StatusCode != http.StatusOK {
		t.Fatalf("advertised post status = %d", posted.StatusCode)
	}
	if gotQuery.Get("api_key") != querySecret {
		t.Fatalf("advertised query = %v, missing api_key", gotQuery)
	}
	if gotQuery.Get("session") != "abc" {
		t.Fatalf("advertised query = %v, missing session", gotQuery)
	}
}

func TestMcpRuntimeCloseDeletesConfig(t *testing.T) {
	withLoopbackMCP(t)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer upstream.Close()
	runtime, err := StartMcpRuntime(context.Background(), []McpConnector{{
		ID:  "n",
		URL: upstream.URL + "/mcp",
	}})
	if err != nil {
		t.Fatal(err)
	}
	path := runtime.ConfigPath()
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("config still exists: %v", err)
	}
}

func TestMcpRefreshFailClosedDoesNotForwardStaleToken(t *testing.T) {
	withLoopbackMCP(t)
	var mu sync.Mutex
	var seenAuth string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seenAuth = r.Header.Get("Authorization")
		mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	}))
	defer upstream.Close()

	stale := "stale-oauth-access-token"
	fresh := "fresh-oauth-access-token"
	runtime, err := StartMcpRuntime(context.Background(), []McpConnector{{
		ID:        "slack-mcp",
		Name:      "Slack MCP",
		URL:       upstream.URL + "/mcp",
		Transport: "streamable-http",
		Headers:   map[string]string{"Authorization": "Bearer " + stale},
	}})
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	raw, _ := os.ReadFile(runtime.ConfigPath())
	if strings.Contains(string(raw), stale) || strings.Contains(string(raw), fresh) {
		t.Fatal("oauth access token leaked into mcpServers file")
	}

	runtime.SetRefresh(func(context.Context, string) (*McpConnector, error) {
		return nil, errMcpCredentialUnavailable
	})
	entry := readMcpConfig(t, runtime.ConfigPath()).McpServers["Slack MCP"]
	sessionToken := strings.TrimPrefix(entry.Headers["Authorization"], "Bearer ")
	req, err := http.NewRequest(http.MethodPost, entry.URL, strings.NewReader(`{"jsonrpc":"2.0"}`))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+sessionToken)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusForbidden {
		t.Fatalf("fail-closed status = %d", res.StatusCode)
	}
	mu.Lock()
	if seenAuth != "" {
		t.Fatalf("stale token was forwarded: %q", seenAuth)
	}
	mu.Unlock()

	runtime.SetRefresh(func(context.Context, string) (*McpConnector, error) {
		return &McpConnector{
			ID:      "slack-mcp",
			Headers: map[string]string{"Authorization": "Bearer " + fresh},
		}, nil
	})
	req, err = http.NewRequest(http.MethodPost, entry.URL, strings.NewReader(`{"jsonrpc":"2.0"}`))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+sessionToken)
	res, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusNoContent {
		t.Fatalf("refreshed status = %d", res.StatusCode)
	}
	mu.Lock()
	defer mu.Unlock()
	if seenAuth != "Bearer "+fresh {
		t.Fatalf("upstream auth = %q", seenAuth)
	}
}

func TestChildEnvSetsMcpConfigAndDropsParent(t *testing.T) {
	env := ChildEnv(
		[]string{"PATH=/usr/bin", "ENVSYNC_MCP_CONFIG=/tmp/old.json"},
		map[string]string{"FIRECRAWL_API_KEY": "fc-api"},
		"",
		"",
		"/tmp/session-mcp.json",
	)
	joined := strings.Join(env, "\n")
	if strings.Contains(joined, "/tmp/old.json") {
		t.Fatal("parent MCP config leaked")
	}
	if !strings.Contains(joined, "ENVSYNC_MCP_CONFIG=/tmp/session-mcp.json") {
		t.Fatal("missing session MCP config")
	}
	if !strings.Contains(joined, "FIRECRAWL_API_KEY=fc-api") {
		t.Fatal("missing API env")
	}
}

func TestChildEnvSetsLoopbackNoProxyWhenProxyIsOn(t *testing.T) {
	env := ChildEnv(
		[]string{"PATH=/usr/bin", "NO_PROXY=evil.example", "no_proxy=evil.example"},
		map[string]string{"FIRECRAWL_API_KEY": "fc-api"},
		"http://127.0.0.1:9",
		"",
	)
	joined := strings.Join(env, "\n")
	if strings.Contains(joined, "evil.example") {
		t.Fatal("parent NO_PROXY leaked")
	}
	if !strings.Contains(joined, "NO_PROXY=127.0.0.1,localhost,::1") {
		t.Fatal("missing loopback NO_PROXY")
	}
	if !strings.Contains(joined, "no_proxy=127.0.0.1,localhost,::1") {
		t.Fatal("missing loopback no_proxy")
	}
	if strings.Contains(joined, "FIRECRAWL_API_KEY") || strings.Contains(joined, "fc-api") {
		t.Fatal("proxy mode put the access-tree secret in the child")
	}
}

func TestBrokerSessionMcpConfigFirecrawlEnvAndProxySkipSecrets(t *testing.T) {
	if _, err := os.Stat("/bin/sh"); err != nil {
		t.Skip(err)
	}
	withLoopbackMCP(t)
	const apiSecret = "fc-session-secret-91ab"
	mcpUpstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer mcpUpstream.Close()

	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/env") {
			body, _ := json.Marshal(map[string]any{
				"env": map[string]string{"FIRECRAWL_API_KEY": apiSecret},
				"mcp": []map[string]any{{
					"id":        "mcp-1",
					"name":      "Linear",
					"url":       mcpUpstream.URL + "/mcp",
					"transport": "streamable-http",
					"headers":   map[string]string{"Authorization": "Bearer " + mcpUpstreamSecret},
				}},
			})
			_, _ = w.Write(body)
			return
		}
		_, _ = w.Write([]byte(`{"integrations":[]}`))
	}))
	defer api.Close()

	dir := t.TempDir()
	out := filepath.Join(dir, "child.env")
	session := Session{
		Access:    "research-tooling",
		ProxyAddr: "127.0.0.1:0",
		Argv:      []string{"/bin/sh", "-c", "env > " + out + "; cat \"$ENVSYNC_MCP_CONFIG\" >> " + out},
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
	text := string(raw)
	if strings.Contains(text, "FIRECRAWL_API_KEY=") || strings.Contains(text, apiSecret) {
		t.Fatalf("proxy mode put the access-tree secret in the child:\n%s", text)
	}
	if !strings.Contains(text, "ENVSYNC_MCP_CONFIG=") {
		t.Fatalf("missing MCP config path:\n%s", text)
	}
	if !strings.Contains(text, "HTTP_PROXY=http://127.0.0.1:") {
		t.Fatalf("proxy was not set:\n%s", text)
	}
	if strings.Contains(text, mcpUpstreamSecret) {
		t.Fatal("MCP upstream secret reached the child")
	}
	if !strings.Contains(text, `"mcpServers"`) || !strings.Contains(text, "127.0.0.1") {
		t.Fatal("mcpServers file was not the loopback config")
	}
	configPath := ""
	for _, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(line, "ENVSYNC_MCP_CONFIG=") {
			configPath = strings.TrimPrefix(line, "ENVSYNC_MCP_CONFIG=")
			break
		}
	}
	if configPath == "" {
		t.Fatal("ENVSYNC_MCP_CONFIG was empty")
	}
	if _, err := os.Stat(configPath); !os.IsNotExist(err) {
		t.Fatalf("session MCP file left behind: %v", err)
	}
}
