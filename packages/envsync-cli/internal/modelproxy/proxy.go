package modelproxy

import (
	"encoding/json"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
)

const (
	RouteOpenAI    = "/v1"
	RouteAnthropic = "/anthropic"
	RouteGeneric   = "/model"
	RouteHealth    = "/healthz"
	RouteHealthAlt = "/_envsync/health"
)

var hopByHop = []string{
	"Connection",
	"Keep-Alive",
	"Proxy-Authenticate",
	"Proxy-Authorization",
	"TE",
	"Trailers",
	"Transfer-Encoding",
	"Upgrade",
}

// Handler is the local HTTPS Model Proxy.
type Handler struct {
	Backend  *url.URL
	Provider string
	OrgID    string
	Proxy    *httputil.ReverseProxy
}

// NewHandler reverse-proxies /v1, /anthropic, and /model to the EnvSync
// Model Proxy API, attaching X-EnvSync-Gateway and CLI auth via transport.
func NewHandler(backend *url.URL, provider, orgID string, transport http.RoundTripper) *Handler {
	h := &Handler{
		Backend:  backend,
		Provider: provider,
		OrgID:    orgID,
	}
	proxy := &httputil.ReverseProxy{
		Rewrite:       h.rewrite,
		FlushInterval: -1,
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			http.Error(w, "model proxy upstream failed", http.StatusBadGateway)
		},
	}
	if transport != nil {
		proxy.Transport = transport
	}
	h.Proxy = proxy
	return h
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	switch {
	case path == RouteHealth || path == RouteHealthAlt:
		h.health(w, r)
	case isProxyPath(path):
		h.Proxy.ServeHTTP(w, r)
	default:
		http.NotFound(w, r)
	}
}

func isProxyPath(path string) bool {
	return path == RouteOpenAI || strings.HasPrefix(path, RouteOpenAI+"/") ||
		path == RouteAnthropic || strings.HasPrefix(path, RouteAnthropic+"/") ||
		path == RouteGeneric || strings.HasPrefix(path, RouteGeneric+"/")
}

func (h *Handler) health(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"status":   "ok",
		"provider": h.Provider,
		"routes":   []string{RouteOpenAI, RouteAnthropic, RouteGeneric},
	})
}

func (h *Handler) rewrite(pr *httputil.ProxyRequest) {
	backend := h.Backend
	out := pr.Out
	in := pr.In
	out.URL.Scheme = backend.Scheme
	out.URL.Host = backend.Host
	out.URL.Path = joinAPIPath(backend.Path, in.URL.Path)
	out.URL.RawPath = ""
	if backend.RawQuery == "" || in.URL.RawQuery == "" {
		out.URL.RawQuery = backend.RawQuery + in.URL.RawQuery
	} else {
		out.URL.RawQuery = backend.RawQuery + "&" + in.URL.RawQuery
	}
	out.Host = backend.Host

	for _, name := range hopByHop {
		out.Header.Del(name)
	}
	// OpenAI/Anthropic SDKs send dummy API keys. EnvSync auth is attached by
	// the round tripper instead; never forward the client's secret headers.
	out.Header.Del("Authorization")
	out.Header.Del("Proxy-Authorization")
	out.Header.Del("X-Api-Key")
	out.Header.Del("Api-Key")

	if h.Provider != "" {
		out.Header.Set("X-EnvSync-Gateway", h.Provider)
	}
	if h.OrgID != "" {
		out.Header.Set("X-EnvSync-Org-Id", h.OrgID)
	}
	out.Header.Set("X-CLI-CMD", "model")
}

func joinAPIPath(backendPath, localPath string) string {
	base := strings.TrimRight(backendPath, "/")
	if !strings.HasPrefix(localPath, "/") {
		localPath = "/" + localPath
	}
	return base + "/api/ai" + localPath
}
