package modelproxy

import (
	"fmt"
	"net"
	"net/url"
	"strconv"
	"strings"
)

const DefaultBindURL = "https://localhost:14447"

// Bind is a validated loopback HTTPS listen URL.
type Bind struct {
	URL        string
	Host       string
	Port       int
	ListenAddr string
}

// ParseBindURL accepts https://localhost:<port> or https://127.0.0.1:<port>
// (and https://[::1]:<port>). Scheme, host, and port are required.
func ParseBindURL(raw string) (Bind, error) {
	value := strings.TrimSpace(raw)
	if value == "" {
		value = DefaultBindURL
	}
	parsed, err := url.Parse(value)
	if err != nil {
		return Bind{}, fmt.Errorf("proxy URL %q is not valid: %w", raw, err)
	}
	if !strings.EqualFold(parsed.Scheme, "https") {
		return Bind{}, fmt.Errorf("proxy URL must use https (got %q)", value)
	}
	if parsed.Opaque != "" || parsed.User != nil {
		return Bind{}, fmt.Errorf("proxy URL %q must be https://host:port", value)
	}
	if parsed.Path != "" && parsed.Path != "/" {
		return Bind{}, fmt.Errorf("proxy URL must not include a path (got %q)", value)
	}
	if parsed.RawQuery != "" || parsed.Fragment != "" {
		return Bind{}, fmt.Errorf("proxy URL must not include a query or fragment (got %q)", value)
	}

	host := parsed.Hostname()
	if host == "" {
		return Bind{}, fmt.Errorf("proxy URL %q is missing a host", value)
	}
	if !isLoopbackHost(host) {
		return Bind{}, fmt.Errorf("proxy host must be localhost, 127.0.0.1, or ::1 (got %q)", host)
	}

	portStr := parsed.Port()
	if portStr == "" {
		return Bind{}, fmt.Errorf("proxy URL %q is missing a port", value)
	}
	port, err := strconv.Atoi(portStr)
	if err != nil || port < 1 || port > 65535 {
		return Bind{}, fmt.Errorf("proxy URL %q has an invalid port", value)
	}

	return Bind{
		URL:        fmt.Sprintf("https://%s", net.JoinHostPort(canonicalHost(host), strconv.Itoa(port))),
		Host:       host,
		Port:       port,
		ListenAddr: net.JoinHostPort(listenHostForListen(host), strconv.Itoa(port)),
	}, nil
}

func canonicalHost(host string) string {
	if host == "::1" {
		return "::1"
	}
	return host
}

func listenHostForListen(host string) string {
	switch strings.ToLower(host) {
	case "localhost":
		return "127.0.0.1"
	case "::1":
		return "::1"
	default:
		return host
	}
}

// isLoopbackHost accepts only names covered by the leaf certificate SANs.
// net.IP.IsLoopback is the whole 127.0.0.0/8 range; the leaf only has 127.0.0.1 and ::1.
func isLoopbackHost(host string) bool {
	switch strings.ToLower(host) {
	case "localhost", "127.0.0.1", "::1":
		return true
	default:
		return false
	}
}

func isSupportedLoopbackIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	return ip.Equal(net.ParseIP("127.0.0.1")) || ip.Equal(net.ParseIP("::1"))
}

func checkBoundLoopback(bound net.Addr) error {
	host, _, err := net.SplitHostPort(bound.String())
	if err != nil || !isSupportedLoopbackIP(net.ParseIP(host)) {
		return fmt.Errorf("proxy bound address %q must be loopback", bound)
	}
	return nil
}
