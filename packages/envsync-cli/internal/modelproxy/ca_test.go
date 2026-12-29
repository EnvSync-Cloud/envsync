package modelproxy

import (
	"crypto/tls"
	"crypto/x509"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestEnsureMaterialSANsAndHandshake(t *testing.T) {
	dir := t.TempDir()
	mat, err := EnsureMaterial(dir)
	if err != nil {
		t.Fatalf("EnsureMaterial: %v", err)
	}
	if mat.CACert == nil || !mat.CACert.IsCA {
		t.Fatal("CA is not a CA")
	}
	if mat.CACert.Subject.CommonName != caCommonName {
		t.Fatalf("CA CN = %q", mat.CACert.Subject.CommonName)
	}
	if !leafSANsOK(mat.LeafCert) {
		t.Fatalf("leaf SANs missing: dns=%v ip=%v eku=%v", mat.LeafCert.DNSNames, mat.LeafCert.IPAddresses, mat.LeafCert.ExtKeyUsage)
	}

	if runtime.GOOS != "windows" {
		for _, path := range []string{mat.CACertPath, mat.CAKeyPath, mat.LeafKeyPath} {
			info, err := os.Stat(path)
			if err != nil {
				t.Fatalf("stat %s: %v", path, err)
			}
			if info.Mode().Perm() != 0o600 {
				t.Errorf("%s mode = %o, want 0600", filepath.Base(path), info.Mode().Perm())
			}
		}
	}

	again, err := EnsureMaterial(dir)
	if err != nil {
		t.Fatalf("EnsureMaterial reuse: %v", err)
	}
	if again.CACert.SerialNumber.Cmp(mat.CACert.SerialNumber) != 0 {
		t.Fatal("CA was regenerated on second call")
	}
	if again.LeafCert.SerialNumber.Cmp(mat.LeafCert.SerialNumber) != 0 {
		t.Fatal("leaf was regenerated on second call")
	}

	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(mat.CAPEM) {
		t.Fatal("failed to parse CA PEM")
	}

	ln, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{
		Certificates: []tls.Certificate{mat.TLSCert},
		MinVersion:   tls.VersionTLS12,
	})
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	defer func() { _ = ln.Close() }()

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	})
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: time.Second}
	go func() { _ = srv.Serve(ln) }()
	t.Cleanup(func() { _ = srv.Close() })

	client := &http.Client{
		Transport: &http.Transport{
			TLSClientConfig: &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12},
		},
		Timeout: 5 * time.Second,
	}
	host, port, err := net.SplitHostPort(ln.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	_ = host
	resp, err := client.Get("https://127.0.0.1:" + port + "/healthz")
	if err != nil {
		t.Fatalf("tls get: %v", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", resp.StatusCode)
	}
}

func TestEnsureMaterialRegeneratesLeafWhenCARotates(t *testing.T) {
	dir := t.TempDir()
	first, err := EnsureMaterial(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(first.CACertPath); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(first.CAKeyPath); err != nil {
		t.Fatal(err)
	}

	second, err := EnsureMaterial(dir)
	if err != nil {
		t.Fatal(err)
	}
	if second.CACert.SerialNumber.Cmp(first.CACert.SerialNumber) == 0 {
		t.Fatal("expected a new CA after deleting CA files")
	}
	if second.LeafCert.SerialNumber.Cmp(first.LeafCert.SerialNumber) == 0 {
		t.Fatal("leaf must be reissued under the new CA")
	}
	if err := second.LeafCert.CheckSignatureFrom(second.CACert); err != nil {
		t.Fatalf("new leaf is not signed by new CA: %v", err)
	}
}

func TestCertificatesMatch(t *testing.T) {
	dir := t.TempDir()
	mat, err := EnsureMaterial(dir)
	if err != nil {
		t.Fatal(err)
	}
	if !CertificatesMatch(mat.CACert, mat.CAPEM) {
		t.Fatal("CA should match its own PEM")
	}
	if CertificatesMatch(mat.CACert, []byte("not a cert")) {
		t.Fatal("garbage should not match")
	}
	if CertificatesMatch(mat.LeafCert, mat.CAPEM) {
		t.Fatal("leaf should not match CA PEM")
	}
}

func TestEnsureMaterialRegeneratesMismatchedCAKey(t *testing.T) {
	dir := t.TempDir()
	first, err := EnsureMaterial(dir)
	if err != nil {
		t.Fatal(err)
	}
	other, err := EnsureMaterial(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(first.CACertPath, other.CAPEM, 0o600); err != nil {
		t.Fatal(err)
	}

	rebuilt, err := EnsureMaterial(dir)
	if err != nil {
		t.Fatalf("mismatched CA was not replaced: %v", err)
	}
	if rebuilt.CACert.SerialNumber.Cmp(other.CACert.SerialNumber) == 0 {
		t.Fatal("reused the certificate that does not match the private key")
	}
	certPEM, keyPEM, err := readPair(rebuilt.CACertPath, rebuilt.CAKeyPath)
	if err != nil {
		t.Fatal(err)
	}
	cert, key, err := parseCertKey(certPEM, keyPEM)
	if err != nil {
		t.Fatal(err)
	}
	if !certMatchesKey(cert, key) {
		t.Fatal("regenerated CA certificate does not match its key")
	}
	if err := rebuilt.LeafCert.CheckSignatureFrom(rebuilt.CACert); err != nil {
		t.Fatal(err)
	}

	again, err := EnsureMaterial(dir)
	if err != nil {
		t.Fatal(err)
	}
	if again.CACert.SerialNumber.Cmp(rebuilt.CACert.SerialNumber) != 0 {
		t.Fatal("a valid CA was regenerated on the next startup")
	}
}

func TestEnsureMaterialConcurrentCallersShareOneCA(t *testing.T) {
	dir := t.TempDir()
	const n = 8
	var wg sync.WaitGroup
	serials := make([]string, n)
	errs := make([]error, n)
	start := make(chan struct{})
	wg.Add(n)
	for i := 0; i < n; i++ {
		go func(i int) {
			defer wg.Done()
			<-start
			mat, err := EnsureMaterial(dir)
			errs[i] = err
			if err == nil && mat.CACert != nil && mat.CACert.SerialNumber != nil {
				serials[i] = mat.CACert.SerialNumber.String()
			}
		}(i)
	}
	close(start)
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			t.Fatalf("caller %d: %v", i, err)
		}
		if serials[i] == "" || serials[i] != serials[0] {
			t.Fatalf("serials = %#v", serials)
		}
	}
}

func TestCertLockBlocksOtherProcess(t *testing.T) {
	if os.Getenv("ENVSYNC_CERT_LOCK_PROBE") == "1" {
		release, err := lockCertDir(os.Getenv("ENVSYNC_CERT_LOCK_DIR"), true)
		if err != nil {
			t.Fatal(err)
		}
		release()
		return
	}

	dir := t.TempDir()
	release, err := lockCertDir(dir, false)
	if err != nil {
		t.Fatal(err)
	}
	held := runCertLockProbe(t, dir)
	if held.err == nil || !strings.Contains(held.out, errCertLockBusy.Error()) {
		t.Fatalf("child acquired the lock while it was held: %v %s", held.err, held.out)
	}
	release()

	free := runCertLockProbe(t, dir)
	if free.err != nil {
		t.Fatalf("child could not lock after release: %v %s", free.err, free.out)
	}
}

type lockProbe struct {
	out string
	err error
}

func runCertLockProbe(t *testing.T, dir string) lockProbe {
	t.Helper()
	cmd := exec.Command(os.Args[0], "-test.run=^TestCertLockBlocksOtherProcess$", "-test.count=1")
	cmd.Env = append(os.Environ(), "ENVSYNC_CERT_LOCK_PROBE=1", "ENVSYNC_CERT_LOCK_DIR="+dir)
	out, err := cmd.CombinedOutput()
	return lockProbe{out: string(out), err: err}
}
