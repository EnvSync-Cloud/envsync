package broker

import (
	"bufio"
	"context"
	"crypto/tls"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type Injector interface {
	Inject(ctx context.Context, host, path string, query map[string]string) (InjectResult, error)
}

type Proxy struct {
	Injector  Injector
	Creds     *HostCredManager
	CA        *Authority
	Log       *log.Logger
	Transport http.RoundTripper
}

func (p *Proxy) roundTrip(req *http.Request) (*http.Response, error) {
	if p.Transport != nil {
		return p.Transport.RoundTrip(req)
	}
	return (&http.Transport{Proxy: nil}).RoundTrip(req)
}

func (p *Proxy) logDecision(host, integration, decision string) {
	if p.Log == nil {
		return
	}
	p.Log.Printf("host=%s integration=%s decision=%s", host, integration, decision)
}

func hostOnly(value string) string {
	value = strings.TrimSpace(strings.ToLower(value))
	if parsed, err := url.Parse("https://" + value); err == nil && parsed.Hostname() != "" {
		return parsed.Hostname()
	}
	if h, _, err := net.SplitHostPort(value); err == nil {
		return h
	}
	return value
}

// injectedQuery keeps only the keys the API says it injected. The API
// response echoes the request's own query alongside its additions and lists
// the names it injected in injected_query_keys; caching the echo would replay
// one request's query onto the next request. An injected key is cached even
// when its value happens to equal the request's own value: it is the API's
// key, not the caller's.
//
// An API that predates the list sends none, and its additions are exactly the
// keys whose value differs from the request's echoed ones.
func injectedQuery(request, response map[string]string, injectedKeys []string) map[string]string {
	out := map[string]string{}
	if len(injectedKeys) == 0 {
		for name, value := range response {
			if existing, ok := request[name]; !ok || existing != value {
				out[name] = value
			}
		}
		return out
	}
	keep := make(map[string]bool, len(injectedKeys))
	for _, name := range injectedKeys {
		keep[name] = true
	}
	for name, value := range response {
		if keep[name] {
			out[name] = value
		}
	}
	return out
}

func (p *Proxy) decide(ctx context.Context, host, path string, query url.Values) (InjectResult, error) {
	key := hostOnly(host) + " " + path
	flat := map[string]string{}
	for name, values := range query {
		if len(values) > 0 {
			flat[name] = values[0]
		}
	}
	return p.Creds.RememberInject(key, func() (InjectResult, error) {
		result, err := p.Injector.Inject(ctx, hostOnly(host), path, flat)
		if err != nil {
			return result, err
		}
		result.Query = injectedQuery(flat, result.Query, result.InjectedQueryKeys)
		return result, nil
	})
}

func applyInject(req *http.Request, result InjectResult) {
	for name, value := range result.Headers {
		req.Header.Set(name, value)
	}
	if len(result.Query) == 0 {
		return
	}
	q := req.URL.Query()
	for name, value := range result.Query {
		q.Set(name, value)
	}
	req.URL.RawQuery = q.Encode()
}

func (p *Proxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodConnect {
		p.connect(w, r)
		return
	}
	p.forward(w, r)
}

func (p *Proxy) forward(w http.ResponseWriter, r *http.Request) {
	host := r.URL.Host
	if host == "" {
		host = r.Host
	}
	path := r.URL.Path
	if path == "" {
		path = "/"
	}
	result, err := p.decide(r.Context(), host, path, r.URL.Query())
	if err != nil {
		http.Error(w, "access tree lookup failed", http.StatusBadGateway)
		p.logDecision(hostOnly(host), "", "error")
		return
	}
	if result.PendingAuth {
		http.Error(w, "provider login is required", http.StatusBadGateway)
		p.logDecision(hostOnly(host), result.Integration, "pending_auth")
		return
	}
	decision := "tunnel"
	if result.Matched {
		decision = "inject"
		applyInject(r, result)
	}
	p.logDecision(hostOnly(host), result.Integration, decision)
	if r.URL.Scheme == "" {
		r.URL.Scheme = "http"
	}
	if r.URL.Host == "" {
		r.URL.Host = host
	}
	out, err := http.NewRequestWithContext(r.Context(), r.Method, r.URL.String(), r.Body)
	if err != nil {
		http.Error(w, "bad request", http.StatusBadGateway)
		return
	}
	out.Header = r.Header.Clone()
	resp, err := p.roundTrip(out)
	if err != nil {
		http.Error(w, "upstream failed", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()
	for name, values := range resp.Header {
		for _, value := range values {
			w.Header().Add(name, value)
		}
	}
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, resp.Body)
}

func (p *Proxy) connect(w http.ResponseWriter, r *http.Request) {
	host := hostOnly(r.Host)
	probe, err := p.decide(r.Context(), host, "/", nil)
	if err != nil {
		http.Error(w, "access tree lookup failed", http.StatusBadGateway)
		return
	}
	hj, ok := w.(http.Hijacker)
	if !ok {
		http.Error(w, "proxy cannot hijack", http.StatusInternalServerError)
		return
	}
	client, bufrw, err := hj.Hijack()
	if err != nil {
		return
	}
	if !probe.MITM && !probe.Matched {
		p.tunnel(client, bufrw, r.Host, host)
		return
	}
	p.mitm(client, bufrw, r.Host, host)
}

func (p *Proxy) tunnel(client net.Conn, bufrw *bufio.ReadWriter, addr, host string) {
	defer client.Close()
	upstream, err := net.DialTimeout("tcp", addr, 10*time.Second)
	if err != nil {
		_, _ = bufrw.WriteString("HTTP/1.1 502 Bad Gateway\r\n\r\n")
		_ = bufrw.Flush()
		p.logDecision(host, "", "error")
		return
	}
	defer upstream.Close()
	_, _ = bufrw.WriteString("HTTP/1.1 200 Connection Established\r\n\r\n")
	_ = bufrw.Flush()
	p.logDecision(host, "", "tunnel")
	go func() { _, _ = io.Copy(upstream, client) }()
	_, _ = io.Copy(client, upstream)
}

func (p *Proxy) mitm(client net.Conn, bufrw *bufio.ReadWriter, addr, host string) {
	defer client.Close()
	if p.CA == nil {
		_, _ = bufrw.WriteString("HTTP/1.1 502 Bad Gateway\r\n\r\n")
		_ = bufrw.Flush()
		return
	}
	leaf, err := p.CA.HostCert(host)
	if err != nil {
		_, _ = bufrw.WriteString("HTTP/1.1 502 Bad Gateway\r\n\r\n")
		_ = bufrw.Flush()
		return
	}
	_, _ = bufrw.WriteString("HTTP/1.1 200 Connection Established\r\n\r\n")
	_ = bufrw.Flush()
	tlsConn := tls.Server(client, &tls.Config{Certificates: []tls.Certificate{leaf}, NextProtos: []string{"http/1.1"}})
	if err := tlsConn.Handshake(); err != nil {
		return
	}
	defer tlsConn.Close()
	req, err := http.ReadRequest(bufio.NewReader(tlsConn))
	if err != nil {
		return
	}
	req.URL.Scheme = "https"
	req.URL.Host = addr
	req.RequestURI = ""
	result, err := p.decide(req.Context(), host, req.URL.Path, req.URL.Query())
	if err != nil {
		_, _ = io.WriteString(tlsConn, "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n")
		return
	}
	decision := "tunnel"
	if result.Matched && !result.PendingAuth {
		applyInject(req, result)
		decision = "inject"
	}
	p.logDecision(host, result.Integration, decision)
	resp, err := p.roundTrip(req)
	if err != nil {
		_, _ = io.WriteString(tlsConn, "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n")
		return
	}
	defer resp.Body.Close()
	_ = resp.Write(tlsConn)
}

// checkLoopbackAddr rejects any proxy bind that is not loopback. The proxy
// serves injected credentials, so a non-loopback address would hand them to
// every other host on the network.
func checkLoopbackAddr(addr string) error {
	host, port, err := net.SplitHostPort(addr)
	if err != nil || port == "" {
		return fmt.Errorf("proxy listen address %q must be host:port", addr)
	}
	if host == "" {
		return fmt.Errorf("proxy listen address %q must be loopback", addr)
	}
	if strings.EqualFold(host, "localhost") {
		return nil
	}
	if ip := net.ParseIP(host); ip == nil || !ip.IsLoopback() {
		return fmt.Errorf("proxy listen address %q must be loopback", addr)
	}
	return nil
}

// checkBoundLoopback verifies the address the kernel actually bound, so a
// hostname that resolves off-host cannot slip past checkLoopbackAddr.
func checkBoundLoopback(bound net.Addr) error {
	host, _, err := net.SplitHostPort(bound.String())
	if err != nil {
		return fmt.Errorf("proxy bound address %q must be loopback", bound)
	}
	if ip := net.ParseIP(host); ip == nil || !ip.IsLoopback() {
		return fmt.Errorf("proxy bound address %q must be loopback", bound)
	}
	return nil
}

func Listen(ctx context.Context, addr string, proxy *Proxy) (string, error) {
	if addr == "" {
		addr = "127.0.0.1:0"
	}
	if err := checkLoopbackAddr(addr); err != nil {
		return "", err
	}
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return "", err
	}
	if err := checkBoundLoopback(ln.Addr()); err != nil {
		ln.Close()
		return "", err
	}
	server := &http.Server{Handler: proxy, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdownCtx)
	}()
	go func() { _ = server.Serve(ln) }()
	return ln.Addr().String(), nil
}

func ProxyURL(addr string) string {
	return fmt.Sprintf("http://%s", addr)
}
