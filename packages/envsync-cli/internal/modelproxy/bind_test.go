package modelproxy

import (
	"net"
	"testing"
)

func TestParseBindURLDefaultAndValid(t *testing.T) {
	got, err := ParseBindURL("")
	if err != nil {
		t.Fatalf("empty: %v", err)
	}
	if got.URL != DefaultBindURL {
		t.Fatalf("default URL = %q", got.URL)
	}
	if got.ListenAddr != "127.0.0.1:14447" {
		t.Fatalf("listen = %q", got.ListenAddr)
	}

	cases := []struct {
		in, url, listen string
	}{
		{"https://localhost:14447", "https://localhost:14447", "127.0.0.1:14447"},
		{"https://127.0.0.1:9443", "https://127.0.0.1:9443", "127.0.0.1:9443"},
		{"https://[::1]:14447", "https://[::1]:14447", "[::1]:14447"},
		{"  https://localhost:1  ", "https://localhost:1", "127.0.0.1:1"},
	}
	for _, tc := range cases {
		got, err := ParseBindURL(tc.in)
		if err != nil {
			t.Fatalf("%q: %v", tc.in, err)
		}
		if got.URL != tc.url {
			t.Errorf("%q URL = %q, want %q", tc.in, got.URL, tc.url)
		}
		if got.ListenAddr != tc.listen {
			t.Errorf("%q listen = %q, want %q", tc.in, got.ListenAddr, tc.listen)
		}
	}
}

func TestParseBindURLRejects(t *testing.T) {
	bads := []string{
		"http://localhost:14447",
		"https://example.com:14447",
		"https://0.0.0.0:14447",
		"https://127.0.0.2:9443",
		"https://127.0.0.0:9443",
		"https://[::ffff:127.0.0.2]:9443",
		"https://localhost",
		"https://localhost:14447/v1",
		"https://localhost:14447?x=1",
		"https://localhost:99999",
		"not a url",
		"localhost:14447",
	}
	for _, raw := range bads {
		if _, err := ParseBindURL(raw); err == nil {
			t.Errorf("%q: expected error", raw)
		}
	}
}

func TestCheckBoundLoopbackMatchesCertificateSANs(t *testing.T) {
	if err := checkBoundLoopback(boundAddr("127.0.0.1:14447")); err != nil {
		t.Fatal(err)
	}
	if err := checkBoundLoopback(boundAddr("[::1]:14447")); err != nil {
		t.Fatal(err)
	}
	if err := checkBoundLoopback(boundAddr("127.0.0.2:9443")); err == nil {
		t.Fatal("accepted 127.0.0.2, which is not in the leaf certificate")
	}
}

type boundAddr string

func (a boundAddr) Network() string { return "tcp" }
func (a boundAddr) String() string  { return string(a) }

var _ net.Addr = boundAddr("")
