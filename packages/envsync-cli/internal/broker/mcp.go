package broker

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

const mcpConfigEnv = "ENVSYNC_MCP_CONFIG"

var (
	errMcpUnauthenticated         = errors.New("mcp loopback request is unauthenticated")
	errMcpCrossOriginRedirect     = errors.New("mcp upstream redirected to another origin")
	errMcpUnsafeUpstream          = errors.New("mcp upstream is not a safe https URL")
	errMcpEndpointOrigin          = errors.New("mcp sse endpoint is not the stream origin")
	errMcpEndpointUnknown         = errors.New("mcp sse message endpoint was not advertised")
	errMcpCredentialUnavailable   = errors.New("mcp credential is unavailable")
)

// allowLoopbackUpstreamForTests lets fixture servers on 127.0.0.1 stand in for
// a public MCP origin. Production stays fail-closed.
var allowLoopbackUpstreamForTests bool

func SetAllowLoopbackUpstreamForTests(v bool) {
	allowLoopbackUpstreamForTests = v
}

// McpConnector is the CLI materialization of one granted MCP integration.
// Headers and query already carry the upstream credential.
type McpConnector struct {
	ID        string            `json:"id"`
	Name      string            `json:"name"`
	URL       string            `json:"url"`
	Transport string            `json:"transport"`
	Headers   map[string]string `json:"headers"`
	Query     map[string]string `json:"query"`
}

type mcpServersFile struct {
	McpServers map[string]mcpServerEntry `json:"mcpServers"`
}

type mcpServerEntry struct {
	URL     string            `json:"url"`
	Headers map[string]string `json:"headers,omitempty"`
}

// McpRuntime is the session-scoped loopback gateways plus the generated
// mcpServers file. Close deletes the file and shuts the listeners.
type McpRuntime struct {
	configPath string
	servers    []*mcpLoopback
}

func (r *McpRuntime) ConfigPath() string {
	if r == nil {
		return ""
	}
	return r.configPath
}

func (r *McpRuntime) SetRefresh(fn mcpHeaderRefresh) {
	if r == nil {
		return
	}
	for _, server := range r.servers {
		server.refresh = fn
	}
}

func (r *McpRuntime) Close() error {
	if r == nil {
		return nil
	}
	var first error
	for _, server := range r.servers {
		if err := server.close(); err != nil && first == nil {
			first = err
		}
	}
	if r.configPath != "" {
		if err := os.Remove(r.configPath); err != nil && !os.IsNotExist(err) && first == nil {
			first = err
		}
		r.configPath = ""
	}
	return first
}

type mcpHeaderRefresh func(ctx context.Context, id string) (*McpConnector, error)

type mcpLoopback struct {
	connector  McpConnector
	token      string
	upstream   *url.URL
	listener   net.Listener
	server     *http.Server
	mu         sync.Mutex
	advertised map[string]string
	refresh    mcpHeaderRefresh
	hadAuth    bool
}

func (l *mcpLoopback) close() error {
	if l.server == nil {
		if l.listener != nil {
			err := l.listener.Close()
			l.listener = nil
			return err
		}
		return nil
	}
	err := l.server.Close()
	l.server = nil
	l.listener = nil
	if err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func (l *mcpLoopback) loopbackURL() string {
	path := l.upstream.EscapedPath()
	if path == "" {
		path = "/"
	}
	return "http://" + l.listener.Addr().String() + path
}

func (l *mcpLoopback) loopbackOrigin() string {
	return "http://" + l.listener.Addr().String()
}

// StartMcpRuntime binds a loopback listener per connector, writes mcpServers
// JSON (mode 0600), and returns a runtime that must be closed when the session
// ends. An empty list writes no file.
func StartMcpRuntime(ctx context.Context, connectors []McpConnector) (*McpRuntime, error) {
	runtime := &McpRuntime{}
	if len(connectors) == 0 {
		return runtime, nil
	}
	file := mcpServersFile{McpServers: map[string]mcpServerEntry{}}
	for _, connector := range connectors {
		loop, err := startMcpLoopback(ctx, connector)
		if err != nil {
			_ = runtime.Close()
			return nil, err
		}
		runtime.servers = append(runtime.servers, loop)
		name := connector.Name
		if name == "" {
			name = connector.ID
		}
		if _, exists := file.McpServers[name]; exists {
			name = name + "-" + connector.ID
		}
		file.McpServers[name] = mcpServerEntry{
			URL:     loop.loopbackURL(),
			Headers: map[string]string{"Authorization": "Bearer " + loop.token},
		}
	}
	raw, err := json.MarshalIndent(file, "", "  ")
	if err != nil {
		_ = runtime.Close()
		return nil, err
	}
	path := filepath.Join(os.TempDir(), fmt.Sprintf("envsync-mcp-%d-%s.json", os.Getpid(), randomHex(8)))
	if err := os.WriteFile(path, raw, 0o600); err != nil {
		_ = runtime.Close()
		return nil, err
	}
	runtime.configPath = path
	return runtime, nil
}

func startMcpLoopback(ctx context.Context, connector McpConnector) (*mcpLoopback, error) {
	if err := assertSafeMcpUpstream(connector.URL); err != nil {
		return nil, err
	}
	upstream, err := url.Parse(connector.URL)
	if err != nil {
		return nil, errMcpUnsafeUpstream
	}
	token := randomHex(32)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	loop := &mcpLoopback{
		connector:  connector,
		token:      token,
		upstream:   upstream,
		listener:   listener,
		advertised: map[string]string{},
		hadAuth:    connector.Headers["Authorization"] != "",
	}
	proxy := &httputil.ReverseProxy{
		Director:       loop.director,
		Transport:      loop.transport(),
		ModifyResponse: loop.modifyResponse,
		FlushInterval:  -1,
		ErrorLog:       log.New(io.Discard, "", 0),
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, err error) {
			http.Error(w, "mcp upstream failed", http.StatusBadGateway)
			_ = err
		},
	}
	loop.server = &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !loop.authorized(r) {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			if err := loop.refreshUpstream(r.Context()); err != nil {
				http.Error(w, "mcp credential unavailable", http.StatusForbidden)
				return
			}
			if err := assertSafeMcpUpstream(loop.upstream.String()); err != nil {
				http.Error(w, "mcp upstream blocked", http.StatusForbidden)
				return
			}
			if strings.EqualFold(loop.connector.Transport, "sse") && r.Method != http.MethodGet {
				if _, ok := loop.lookupAdvertised(r); !ok {
					http.Error(w, "mcp endpoint was not advertised", http.StatusForbidden)
					return
				}
			}
			proxy.ServeHTTP(w, r)
		}),
		BaseContext: func(net.Listener) context.Context { return ctx },
	}
	go func() { _ = loop.server.Serve(listener) }()
	return loop, nil
}

func (l *mcpLoopback) authorized(r *http.Request) bool {
	got := r.Header.Get("Authorization")
	want := "Bearer " + l.token
	if len(got) != len(want) {
		return false
	}
	var diff byte
	for i := 0; i < len(got); i++ {
		diff |= got[i] ^ want[i]
	}
	return diff == 0
}

func (l *mcpLoopback) refreshUpstream(ctx context.Context) error {
	if l.refresh == nil {
		return nil
	}
	next, err := l.refresh(ctx, l.connector.ID)
	if err != nil || next == nil {
		return errMcpCredentialUnavailable
	}
	if l.hadAuth && next.Headers["Authorization"] == "" {
		return errMcpCredentialUnavailable
	}
	l.mu.Lock()
	l.connector.Headers = next.Headers
	l.connector.Query = next.Query
	l.mu.Unlock()
	return nil
}

func (l *mcpLoopback) snapshotForward() (map[string]string, map[string]string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	headers := map[string]string{}
	for name, value := range l.connector.Headers {
		headers[name] = value
	}
	query := map[string]string{}
	for name, value := range l.connector.Query {
		query[name] = value
	}
	return headers, query
}

func (l *mcpLoopback) director(req *http.Request) {
	req.URL.Scheme = l.upstream.Scheme
	req.URL.Host = l.upstream.Host
	req.RequestURI = ""
	if req.URL.Path == "" {
		req.URL.Path = "/"
	}
	headers, injectedQuery := l.snapshotForward()
	req.Host = l.upstream.Host
	req.Header.Del("Authorization")
	for name, value := range headers {
		req.Header.Set(name, value)
	}
	if advertised, ok := l.lookupAdvertised(req); ok {
		if parsed, err := url.Parse(advertised); err == nil {
			req.URL.Path = parsed.Path
			req.URL.RawQuery = parsed.RawQuery
		}
	}
	query := req.URL.Query()
	for name, value := range injectedQuery {
		query.Set(name, value)
	}
	req.URL.RawQuery = query.Encode()
}

func (l *mcpLoopback) transport() http.RoundTripper {
	dialer := &net.Dialer{}
	return &http.Transport{
		Proxy: nil,
		DialTLSContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(address)
			if err != nil {
				host = address
				port = "443"
			}
			ip, err := resolvePublicMCPHost(host)
			if err != nil {
				return nil, err
			}
			conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip, port))
			if err != nil {
				return nil, err
			}
			tlsConn := tls.Client(conn, &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12})
			if err := tlsConn.HandshakeContext(ctx); err != nil {
				_ = conn.Close()
				return nil, err
			}
			return tlsConn, nil
		},
		DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			if !allowLoopbackUpstreamForTests {
				return nil, errMcpUnsafeUpstream
			}
			return dialer.DialContext(ctx, network, address)
		},
	}
}

func (l *mcpLoopback) modifyResponse(res *http.Response) error {
	if res.StatusCode >= 300 && res.StatusCode < 400 {
		location := res.Header.Get("Location")
		if location == "" {
			return errMcpCrossOriginRedirect
		}
		next, err := res.Request.URL.Parse(location)
		if err != nil {
			return errMcpCrossOriginRedirect
		}
		if next.Scheme != res.Request.URL.Scheme || next.Host != res.Request.URL.Host {
			return errMcpCrossOriginRedirect
		}
		res.Header.Set("Location", l.rewriteURL(next))
	}
	if !strings.Contains(strings.ToLower(res.Header.Get("Content-Type")), "text/event-stream") {
		return nil
	}
	original := res.Body
	res.Body = &sseRewriter{
		loop:   l,
		stream: res.Request.URL,
		src:    original,
		reader: bufio.NewReader(original),
	}
	res.ContentLength = -1
	res.Header.Del("Content-Length")
	return nil
}

func (l *mcpLoopback) rewriteURL(target *url.URL) string {
	return l.loopbackOrigin() + target.RequestURI()
}

func (l *mcpLoopback) rememberAdvertised(stream *url.URL, data string) (string, error) {
	parsed, err := stream.Parse(strings.TrimSpace(data))
	if err != nil {
		return "", errMcpEndpointOrigin
	}
	if parsed.User != nil {
		return "", errMcpEndpointOrigin
	}
	if parsed.Scheme != stream.Scheme || parsed.Host != stream.Host {
		return "", errMcpEndpointOrigin
	}
	l.mu.Lock()
	if l.advertised == nil {
		l.advertised = map[string]string{}
	}
	l.advertised[parsed.RequestURI()] = parsed.String()
	l.mu.Unlock()
	return l.rewriteURL(parsed), nil
}

func (l *mcpLoopback) lookupAdvertised(r *http.Request) (string, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.advertised) == 0 {
		return "", false
	}
	value, ok := l.advertised[r.URL.RequestURI()]
	return value, ok
}

// sseRewriter filters an upstream SSE body on the ReverseProxy read path so
// advertised endpoints are rewritten without a second goroutine or pipe.
type sseRewriter struct {
	loop    *mcpLoopback
	stream  *url.URL
	src     io.ReadCloser
	reader  *bufio.Reader
	pending bytes.Buffer
	event   string
	data    []string
	err     error
	eof     bool
}

func (s *sseRewriter) Read(p []byte) (int, error) {
	for s.pending.Len() == 0 && s.err == nil && !s.eof {
		if err := s.pull(); err != nil {
			if errors.Is(err, io.EOF) {
				s.eof = true
				if flushErr := s.flush(); flushErr != nil {
					s.err = flushErr
				}
				continue
			}
			s.err = err
		}
	}
	if s.pending.Len() > 0 {
		n, _ := s.pending.Read(p)
		if s.pending.Len() > 0 {
			return n, nil
		}
		if s.err != nil {
			return n, s.err
		}
		if s.eof {
			return n, io.EOF
		}
		return n, nil
	}
	if s.err != nil {
		return 0, s.err
	}
	if s.eof {
		return 0, io.EOF
	}
	return 0, nil
}

func (s *sseRewriter) Close() error {
	if s.src == nil {
		return nil
	}
	return s.src.Close()
}

func (s *sseRewriter) pull() error {
	line, err := s.reader.ReadString('\n')
	if len(line) > 0 {
		trimmed := strings.TrimRight(line, "\r\n")
		switch {
		case trimmed == "":
			if flushErr := s.flush(); flushErr != nil {
				return flushErr
			}
		case strings.HasPrefix(trimmed, "event:"):
			s.event = strings.TrimSpace(strings.TrimPrefix(trimmed, "event:"))
		case strings.HasPrefix(trimmed, "data:"):
			s.data = append(s.data, strings.TrimSpace(strings.TrimPrefix(trimmed, "data:")))
		default:
			s.pending.WriteString(line)
		}
	}
	return err
}

func (s *sseRewriter) flush() error {
	if s.event == "endpoint" {
		rewritten, err := s.loop.rememberAdvertised(s.stream, strings.Join(s.data, "\n"))
		if err != nil {
			return err
		}
		s.data = []string{rewritten}
	}
	if s.event != "" {
		s.pending.WriteString("event: " + s.event + "\n")
	}
	for _, line := range s.data {
		s.pending.WriteString("data: " + line + "\n")
	}
	if s.event != "" || len(s.data) > 0 {
		s.pending.WriteString("\n")
	}
	s.event = ""
	s.data = nil
	return nil
}

func (l *mcpLoopback) rewriteSSE(dst io.Writer, src io.Reader, stream *url.URL) error {
	body := &sseRewriter{
		loop:   l,
		stream: stream,
		reader: bufio.NewReader(src),
	}
	_, err := io.Copy(dst, body)
	if err != nil && !errors.Is(err, io.EOF) {
		return err
	}
	return nil
}

func assertSafeMcpUpstream(raw string) error {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Host == "" || parsed.User != nil || parsed.Fragment != "" {
		return errMcpUnsafeUpstream
	}
	if parsed.Scheme != "https" {
		if allowLoopbackUpstreamForTests && parsed.Scheme == "http" && isLoopbackHost(parsed.Hostname()) {
			return nil
		}
		return errMcpUnsafeUpstream
	}
	host := parsed.Hostname()
	if isBlockedMCPHost(host) {
		return errMcpUnsafeUpstream
	}
	if ip := net.ParseIP(host); ip != nil {
		if mcpIPBlocked(ip) {
			return errMcpUnsafeUpstream
		}
		return nil
	}
	_, err = resolvePublicMCPHost(host)
	return err
}

func resolvePublicMCPHost(host string) (string, error) {
	if allowLoopbackUpstreamForTests && isLoopbackHost(host) {
		return host, nil
	}
	if isBlockedMCPHost(host) {
		return "", errMcpUnsafeUpstream
	}
	if ip := net.ParseIP(host); ip != nil {
		if mcpIPBlocked(ip) {
			return "", errMcpUnsafeUpstream
		}
		return ip.String(), nil
	}
	addrs, err := net.LookupIP(host)
	if err != nil || len(addrs) == 0 {
		return "", errMcpUnsafeUpstream
	}
	var first string
	for _, addr := range addrs {
		if mcpIPBlocked(addr) {
			return "", errMcpUnsafeUpstream
		}
		if first == "" {
			first = addr.String()
		}
	}
	if first == "" {
		return "", errMcpUnsafeUpstream
	}
	return first, nil
}

func isLoopbackHost(host string) bool {
	host = strings.Trim(strings.ToLower(host), "[]")
	if host == "localhost" || strings.HasSuffix(host, ".localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func isBlockedMCPHost(host string) bool {
	host = strings.Trim(strings.ToLower(strings.TrimSpace(host)), "[]")
	host = strings.TrimRight(host, ".")
	if host == "" {
		return true
	}
	if host == "localhost" || strings.HasSuffix(host, ".localhost") {
		return !allowLoopbackUpstreamForTests
	}
	if strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") {
		return true
	}
	if ip := net.ParseIP(host); ip != nil {
		return mcpIPBlocked(ip)
	}
	return false
}

func mcpIPBlocked(ip net.IP) bool {
	if ip == nil {
		return true
	}
	if allowLoopbackUpstreamForTests && ip.IsLoopback() {
		return false
	}
	if v4 := ip.To4(); v4 != nil {
		return mcpV4Blocked(v4)
	}
	if embedded := embeddedLoginV4(ip); embedded != nil {
		return mcpV4Blocked(embedded)
	}
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast()
}

func mcpV4Blocked(v4 net.IP) bool {
	if v4 == nil {
		return true
	}
	if allowLoopbackUpstreamForTests && v4.IsLoopback() {
		return false
	}
	if v4.IsLoopback() || v4.IsPrivate() || v4.IsLinkLocalUnicast() || v4.IsLinkLocalMulticast() || v4.IsUnspecified() || v4.IsMulticast() {
		return true
	}
	if v4[0] == 0 {
		return true
	}
	if v4[0] == 100 && v4[1] >= 64 && v4[1] <= 127 {
		return true
	}
	if v4[0] == 192 && v4[1] == 0 && v4[2] == 0 {
		return true
	}
	if v4[0] == 198 && (v4[1] == 18 || v4[1] == 19) {
		return true
	}
	return v4[0] >= 240
}

func randomHex(n int) string {
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		panic(err)
	}
	return hex.EncodeToString(buf)
}
