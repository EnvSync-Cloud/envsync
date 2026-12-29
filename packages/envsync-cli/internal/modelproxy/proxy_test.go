package modelproxy

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"strings"
	"testing"
	"time"
)

type roundTripRecorder struct {
	upstream http.Handler
	last     *http.Request
}

func (r *roundTripRecorder) RoundTrip(req *http.Request) (*http.Response, error) {
	r.last = req
	rec := httptest.NewRecorder()
	r.upstream.ServeHTTP(rec, req)
	resp := rec.Result()
	return resp, nil
}

func TestHandlerHealthAndRoutes(t *testing.T) {
	var seen []string
	var lastAuth, lastGateway, lastAPIKey string
	upstream := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = append(seen, r.Method+" "+r.URL.Path)
		lastAuth = r.Header.Get("Authorization")
		lastGateway = r.Header.Get("X-EnvSync-Gateway")
		lastAPIKey = r.Header.Get("X-Api-Key")
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	})
	rec := &roundTripRecorder{upstream: upstream}
	backend, _ := url.Parse("http://envsync.example")
	h := NewHandler(backend, "openai-rearch-model", "gw-1", "org-1", rec)

	health := httptest.NewRecorder()
	h.ServeHTTP(health, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if health.Code != http.StatusOK {
		t.Fatalf("health status = %d", health.Code)
	}
	var body map[string]any
	if err := json.Unmarshal(health.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["provider"] != "openai-rearch-model" {
		t.Fatalf("provider = %v", body["provider"])
	}

	alt := httptest.NewRecorder()
	h.ServeHTTP(alt, httptest.NewRequest(http.MethodGet, "/_envsync/health", nil))
	if alt.Code != http.StatusOK {
		t.Fatalf("alt health = %d", alt.Code)
	}

	missing := httptest.NewRecorder()
	h.ServeHTTP(missing, httptest.NewRequest(http.MethodGet, "/other", nil))
	if missing.Code != http.StatusNotFound {
		t.Fatalf("other = %d", missing.Code)
	}

	cases := []struct {
		path, want string
	}{
		{"/v1/chat/completions", "/api/ai/v1/chat/completions"},
		{"/v1", "/api/ai/v1"},
		{"/anthropic/v1/messages", "/api/ai/anthropic/v1/messages"},
		{"/anthropic", "/api/ai/anthropic"},
		{"/model/foo", "/api/ai/model/foo"},
		{"/model", "/api/ai/model"},
	}
	for _, tc := range cases {
		req := httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(`{"model":"gpt-4o-mini"}`))
		req.Header.Set("Authorization", "Bearer sk-dummy")
		req.Header.Set("X-Api-Key", "sk-ant-dummy")
		req.Header.Set("Content-Type", "application/json")
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, req)
		if rr.Code != http.StatusOK {
			t.Fatalf("%s status = %d", tc.path, rr.Code)
		}
		if rec.last == nil || rec.last.URL.Path != tc.want {
			t.Fatalf("%s forwarded to %v, want %s", tc.path, rec.last.URL, tc.want)
		}
		if lastAuth != "" {
			t.Fatalf("%s forwarded Authorization", tc.path)
		}
		if lastAPIKey != "" {
			t.Fatalf("%s forwarded X-Api-Key", tc.path)
		}
		if lastGateway != "gw-1" {
			t.Fatalf("gateway header = %q", lastGateway)
		}
		if rec.last.Header.Get("X-EnvSync-Org-Id") != "org-1" {
			t.Fatalf("org header = %q", rec.last.Header.Get("X-EnvSync-Org-Id"))
		}
	}
}

func TestHandlerSSEPassthrough(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/ai/v1/chat/completions" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		flusher, ok := w.(http.Flusher)
		if !ok {
			t.Fatal("upstream is not a flusher")
		}
		for _, frame := range []string{"data: one\n\n", "data: two\n\n", "data: [DONE]\n\n"} {
			_, _ = io.WriteString(w, frame)
			flusher.Flush()
			time.Sleep(20 * time.Millisecond)
		}
	}))
	t.Cleanup(upstream.Close)

	backend, err := url.Parse(upstream.URL)
	if err != nil {
		t.Fatal(err)
	}
	h := NewHandler(backend, "openai-rearch-model", "gw-1", "", nil)
	proxy := httptest.NewServer(h)
	t.Cleanup(proxy.Close)

	resp, err := http.Post(proxy.URL+"/v1/chat/completions", "application/json", strings.NewReader(`{"stream":true}`))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", resp.StatusCode)
	}
	if !strings.Contains(resp.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("content-type = %q", resp.Header.Get("Content-Type"))
	}

	scanner := bufio.NewScanner(resp.Body)
	var frames []string
	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(line, "data:") {
			frames = append(frames, strings.TrimSpace(strings.TrimPrefix(line, "data:")))
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(frames, ",")
	if !strings.Contains(joined, "one") || !strings.Contains(joined, "two") || !strings.Contains(joined, "[DONE]") {
		t.Fatalf("frames = %v", frames)
	}
}

func TestHandlerRejectsDotSegments(t *testing.T) {
	rec := &roundTripRecorder{upstream: http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("dot-segment path was forwarded")
	})}
	backend, _ := url.Parse("http://envsync.example")
	h := NewHandler(backend, "display-name", "gw-1", "org-1", rec)

	attacks := []string{
		"http://127.0.0.1/v1/%2e%2e/gateways/gw-1",
		"http://127.0.0.1/v1/%2e%2e%2fgateways/gw-1",
		"http://127.0.0.1/v1/%252e%252e/gateways/gw-1",
		"http://127.0.0.1/v1/foo/../../gateways/gw-1",
		"http://127.0.0.1/v1/./chat",
		"http://127.0.0.1/anthropic/../gateways/gw-1",
		"http://127.0.0.1/model/../../gateways/gw-1",
		"http://127.0.0.1/v1/..\\gateways/gw-1",
	}
	for _, raw := range attacks {
		req := httptest.NewRequest(http.MethodDelete, raw, nil)
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, req)
		if rr.Code != http.StatusNotFound {
			t.Fatalf("%s status = %d path=%q", raw, rr.Code, req.URL.Path)
		}
		if rec.last != nil {
			t.Fatalf("%s forwarded to %s", raw, rec.last.URL.Path)
		}

		out := req.Clone(req.Context())
		h.rewrite(&httputil.ProxyRequest{In: req, Out: out})
		if out.URL.Host == backend.Host {
			t.Fatalf("%s rewrite kept API host path=%q", raw, out.URL.Path)
		}
		if strings.Contains(out.URL.Path, "..") || strings.Contains(out.URL.EscapedPath(), "..") {
			t.Fatalf("%s outbound path %q", raw, out.URL.EscapedPath())
		}
		_, err := h.Proxy.Transport.RoundTrip(out)
		if !errors.Is(err, errOutsideMount) {
			t.Fatalf("%s guard err = %v", raw, err)
		}
	}
}
