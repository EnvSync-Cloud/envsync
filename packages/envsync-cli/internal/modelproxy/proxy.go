package modelproxy

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httputil"
	"net/url"
	"path"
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
	Backend *url.URL
	// Provider is the gateway display name. It is not the upstream selector.
	Provider string
	// GatewayID is the stable gateway id sent as X-EnvSync-Gateway.
	GatewayID string
	OrgID     string
	Proxy     *httputil.ReverseProxy
}

// NewHandler reverse-proxies /v1, /anthropic, and /model to the EnvSync
// Model Proxy API, attaching X-EnvSync-Gateway and CLI auth via transport.
// providerName is display-only. gatewayID is the selector and survives a rename.
func NewHandler(backend *url.URL, providerName, gatewayID, orgID string, transport http.RoundTripper) *Handler {
	h := &Handler{
		Backend:   backend,
		Provider:  providerName,
		GatewayID: gatewayID,
		OrgID:     orgID,
	}
	base := transport
	if base == nil {
		base = http.DefaultTransport
	}
	proxy := &httputil.ReverseProxy{
		Rewrite:       h.rewrite,
		FlushInterval: -1,
		Transport: &mountGuard{
			base:        base,
			backendPath: backendPathOf(backend),
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			http.Error(w, "model proxy upstream failed", http.StatusBadGateway)
		},
	}
	h.Proxy = proxy
	return h
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	switch {
	case path == RouteHealth || path == RouteHealthAlt:
		h.health(w, r)
	case forwardAPIPath(h.Backend, r.URL) != "":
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
	for _, name := range hopByHop {
		out.Header.Del(name)
	}
	// OpenAI/Anthropic SDKs send dummy API keys. EnvSync auth is attached by
	// the round tripper instead; never forward the client's secret headers.
	out.Header.Del("Authorization")
	out.Header.Del("Proxy-Authorization")
	out.Header.Del("X-Api-Key")
	out.Header.Del("Api-Key")

	if h.GatewayID != "" {
		out.Header.Set("X-EnvSync-Gateway", h.GatewayID)
	}
	if h.OrgID != "" {
		out.Header.Set("X-EnvSync-Org-Id", h.OrgID)
	}
	out.Header.Set("X-CLI-CMD", "model")

	if backend.RawQuery == "" || in.URL.RawQuery == "" {
		out.URL.RawQuery = backend.RawQuery + in.URL.RawQuery
	} else {
		out.URL.RawQuery = backend.RawQuery + "&" + in.URL.RawQuery
	}
	out.URL.Scheme = backend.Scheme
	out.URL.RawPath = ""
	joined := forwardAPIPath(backend, in.URL)
	if joined == "" {
		// Do not send the CLI credential to a path outside /api/ai.
		out.URL.Host = "invalid.invalid"
		out.URL.Path = "/"
		out.Host = "invalid.invalid"
		return
	}
	out.URL.Host = backend.Host
	out.URL.Path = joined
	out.Host = backend.Host
}

func joinAPIPath(backendPath, localPath string) string {
	base := strings.TrimRight(backendPath, "/")
	if !strings.HasPrefix(localPath, "/") {
		localPath = "/" + localPath
	}
	return base + "/api/ai" + localPath
}

func backendPathOf(backend *url.URL) string {
	if backend == nil {
		return ""
	}
	return backend.Path
}

// forwardAPIPath returns the upstream path for a local model route.
// An empty result means the request must not be forwarded. Dot segments are
// rejected after decoding so a path such as /v1/%2e%2e/gateways/id cannot
// leave the /api/ai mount once the API resolves "..".
func forwardAPIPath(backend *url.URL, in *url.URL) string {
	if backend == nil {
		return ""
	}
	local, ok := localProxyPath(in)
	if !ok {
		return ""
	}
	joined := joinAPIPath(backend.Path, local)
	if !staysUnderAIMount(backend.Path, joined) {
		return ""
	}
	return joined
}

func localProxyPath(in *url.URL) (string, bool) {
	if in == nil || !relayPathSafe(in.Path) {
		return "", false
	}
	if in.RawPath != "" {
		decoded, err := url.PathUnescape(in.RawPath)
		if err != nil || decoded != in.Path || !relayPathSafe(in.RawPath) {
			return "", false
		}
	}
	decoded, ok := decodePathFully(in.Path)
	if !ok || !relayPathSafe(decoded) {
		return "", false
	}
	cleaned := path.Clean(decoded)
	if !isProxyPath(cleaned) || !relayPathSafe(cleaned) {
		return "", false
	}
	return cleaned, true
}

func aiMount(backendPath string) string {
	base := strings.TrimRight(backendPath, "/")
	return path.Clean(base + "/api/ai")
}

func staysUnderAIMount(backendPath, candidate string) bool {
	if !relayPathSafe(candidate) {
		return false
	}
	mount := aiMount(backendPath)
	cleaned := path.Clean(candidate)
	if cleaned != candidate && strings.TrimRight(candidate, "/") != cleaned {
		return false
	}
	return cleaned == mount || strings.HasPrefix(cleaned, mount+"/")
}

// relayPathSafe is true when p has no "." or ".." segments even after
// repeated percent-decoding, and cleaning does not drop a segment.
func relayPathSafe(p string) bool {
	if p == "" || p[0] != '/' {
		return false
	}
	if strings.ContainsAny(p, "\\\x00") {
		return false
	}
	decoded, ok := decodePathFully(p)
	if !ok || strings.ContainsAny(decoded, "\\\x00") {
		return false
	}
	if hasDotSegment(p) || hasDotSegment(decoded) {
		return false
	}
	return samePathSegments(decoded, path.Clean(decoded))
}

func hasDotSegment(p string) bool {
	for _, seg := range strings.Split(p, "/") {
		if seg == "." || seg == ".." {
			return true
		}
	}
	return false
}

func decodePathFully(p string) (string, bool) {
	cur := p
	for range 8 {
		next, err := url.PathUnescape(cur)
		if err != nil {
			return "", false
		}
		if next == cur {
			return cur, true
		}
		cur = next
	}
	return "", false
}

func samePathSegments(original, cleaned string) bool {
	left := nonemptySegments(original)
	right := nonemptySegments(cleaned)
	if len(left) != len(right) {
		return false
	}
	for i := range left {
		if left[i] != right[i] {
			return false
		}
	}
	return true
}

func nonemptySegments(p string) []string {
	parts := strings.Split(p, "/")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		if part != "" {
			out = append(out, part)
		}
	}
	return out
}

var errOutsideMount = errors.New("refusing to forward a path outside /api/ai")

// mountGuard is the last check before a credentialed request leaves the process.
type mountGuard struct {
	base        http.RoundTripper
	backendPath string
}

func (g *mountGuard) RoundTrip(req *http.Request) (*http.Response, error) {
	if req == nil || req.URL == nil || !outboundPathAllowed(g.backendPath, req.URL) {
		return nil, errOutsideMount
	}
	base := g.base
	if base == nil {
		base = http.DefaultTransport
	}
	return base.RoundTrip(req)
}

func outboundPathAllowed(backendPath string, u *url.URL) bool {
	if u == nil || !staysUnderAIMount(backendPath, u.Path) {
		return false
	}
	if u.RawPath == "" {
		return true
	}
	decoded, err := url.PathUnescape(u.RawPath)
	if err != nil || !relayPathSafe(u.RawPath) || !staysUnderAIMount(backendPath, decoded) {
		return false
	}
	return true
}
