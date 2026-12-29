package modelproxy

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"fmt"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"time"
)

const (
	caCertFile   = "local-proxy-ca.pem"
	caKeyFile    = "local-proxy-ca.key"
	leafCertFile = "local-proxy-leaf.pem"
	leafKeyFile  = "local-proxy-leaf.key"

	caCommonName   = "EnvSync Local Proxy Root CA"
	leafCommonName = "localhost"

	caTTL   = 10 * 365 * 24 * time.Hour
	leafTTL = 397 * 24 * time.Hour
)

// Material is the persisted local-proxy CA plus a localhost leaf.
type Material struct {
	Dir          string
	CACertPath   string
	CAKeyPath    string
	LeafCertPath string
	LeafKeyPath  string
	CACert       *x509.Certificate
	LeafCert     *x509.Certificate
	TLSCert      tls.Certificate
	CAPEM        []byte
}

// EnsureMaterial creates or reuses the local proxy CA and leaf in dir.
// The directory is 0700; private keys are 0600.
func EnsureMaterial(dir string) (*Material, error) {
	if dir == "" {
		return nil, fmt.Errorf("certs directory is required")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("failed to create certs directory: %w", err)
	}
	if err := os.Chmod(dir, 0o700); err != nil && !chmodUnsupported() {
		return nil, fmt.Errorf("failed to set certs directory permissions: %w", err)
	}

	// Two processes can bind different ports and still share this directory.
	// Hold the lock across CA and leaf load/create/persist so they cannot
	// publish different generations.
	release, err := acquireCertLock(dir)
	if err != nil {
		return nil, err
	}
	defer release()

	caCertPath := filepath.Join(dir, caCertFile)
	caKeyPath := filepath.Join(dir, caKeyFile)
	leafCertPath := filepath.Join(dir, leafCertFile)
	leafKeyPath := filepath.Join(dir, leafKeyFile)

	caCert, caKey, caPEM, err := loadOrCreateCA(caCertPath, caKeyPath)
	if err != nil {
		return nil, err
	}
	leafCert, tlsCert, err := loadOrCreateLeaf(leafCertPath, leafKeyPath, caCert, caKey)
	if err != nil {
		return nil, err
	}

	return &Material{
		Dir:          dir,
		CACertPath:   caCertPath,
		CAKeyPath:    caKeyPath,
		LeafCertPath: leafCertPath,
		LeafKeyPath:  leafKeyPath,
		CACert:       caCert,
		LeafCert:     leafCert,
		TLSCert:      tlsCert,
		CAPEM:        caPEM,
	}, nil
}

func loadOrCreateCA(certPath, keyPath string) (*x509.Certificate, *ecdsa.PrivateKey, []byte, error) {
	if certPEM, keyPEM, err := readPair(certPath, keyPath); err == nil {
		cert, key, err := parseCertKey(certPEM, keyPEM)
		// A crashed rotation can leave a new certificate beside the previous key.
		// Both PEMs parse; signing a leaf then fails on every later startup.
		if err == nil && cert.IsCA && certMatchesKey(cert, key) && time.Now().Before(cert.NotAfter.Add(-24*time.Hour)) {
			return cert, key, certPEM, nil
		}
	}

	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("failed to generate local proxy CA key: %w", err)
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	if err != nil {
		return nil, nil, nil, fmt.Errorf("failed to generate CA serial: %w", err)
	}
	template := &x509.Certificate{
		SerialNumber:          serial,
		Subject:               pkix.Name{CommonName: caCommonName, Organization: []string{"EnvSync"}},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(caTTL),
		IsCA:                  true,
		BasicConstraintsValid: true,
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageCRLSign | x509.KeyUsageDigitalSignature,
		MaxPathLenZero:        true,
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("failed to create local proxy CA: %w", err)
	}
	cert, err := x509.ParseCertificate(der)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("failed to parse local proxy CA: %w", err)
	}
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	keyPEM, err := encodePrivateKey(key)
	if err != nil {
		return nil, nil, nil, err
	}
	if err := writeFile(certPath, certPEM, 0o600); err != nil {
		return nil, nil, nil, err
	}
	if err := writeFile(keyPath, keyPEM, 0o600); err != nil {
		return nil, nil, nil, err
	}
	return cert, key, certPEM, nil
}

func loadOrCreateLeaf(certPath, keyPath string, ca *x509.Certificate, caKey *ecdsa.PrivateKey) (*x509.Certificate, tls.Certificate, error) {
	if certPEM, keyPEM, err := readPair(certPath, keyPath); err == nil {
		cert, _, err := parseCertKey(certPEM, keyPEM)
		if err == nil && leafSANsOK(cert) && leafSignedByCA(cert, ca) && time.Now().Before(cert.NotAfter.Add(-24*time.Hour)) {
			tlsCert, err := tls.X509KeyPair(certPEM, keyPEM)
			if err == nil {
				tlsCert.Leaf = cert
				return cert, tlsCert, nil
			}
		}
	}

	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, tls.Certificate{}, fmt.Errorf("failed to generate local proxy leaf key: %w", err)
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	if err != nil {
		return nil, tls.Certificate{}, fmt.Errorf("failed to generate leaf serial: %w", err)
	}
	template := &x509.Certificate{
		SerialNumber: serial,
		Subject:      pkix.Name{CommonName: leafCommonName, Organization: []string{"EnvSync"}},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(leafTTL),
		KeyUsage:     x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		DNSNames:     []string{"localhost"},
		IPAddresses:  []net.IP{net.ParseIP("127.0.0.1"), net.ParseIP("::1")},
	}
	der, err := x509.CreateCertificate(rand.Reader, template, ca, &key.PublicKey, caKey)
	if err != nil {
		return nil, tls.Certificate{}, fmt.Errorf("failed to create local proxy leaf: %w", err)
	}
	cert, err := x509.ParseCertificate(der)
	if err != nil {
		return nil, tls.Certificate{}, fmt.Errorf("failed to parse local proxy leaf: %w", err)
	}
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	keyPEM, err := encodePrivateKey(key)
	if err != nil {
		return nil, tls.Certificate{}, err
	}
	if err := writeFile(certPath, certPEM, 0o600); err != nil {
		return nil, tls.Certificate{}, err
	}
	if err := writeFile(keyPath, keyPEM, 0o600); err != nil {
		return nil, tls.Certificate{}, err
	}
	tlsCert, err := tls.X509KeyPair(certPEM, keyPEM)
	if err != nil {
		return nil, tls.Certificate{}, err
	}
	tlsCert.Leaf = cert
	return cert, tlsCert, nil
}

func certMatchesKey(cert *x509.Certificate, key *ecdsa.PrivateKey) bool {
	if cert == nil || key == nil || cert.PublicKey == nil {
		return false
	}
	return key.PublicKey.Equal(cert.PublicKey)
}

func leafSignedByCA(cert, ca *x509.Certificate) bool {
	if cert == nil || ca == nil {
		return false
	}
	return cert.CheckSignatureFrom(ca) == nil
}

func leafSANsOK(cert *x509.Certificate) bool {
	hasDNS := false
	for _, name := range cert.DNSNames {
		if name == "localhost" {
			hasDNS = true
			break
		}
	}
	hasV4, hasV6 := false, false
	for _, ip := range cert.IPAddresses {
		if ip.Equal(net.ParseIP("127.0.0.1")) {
			hasV4 = true
		}
		if ip.Equal(net.ParseIP("::1")) {
			hasV6 = true
		}
	}
	hasServerAuth := false
	for _, usage := range cert.ExtKeyUsage {
		if usage == x509.ExtKeyUsageServerAuth {
			hasServerAuth = true
		}
	}
	return hasDNS && hasV4 && hasV6 && hasServerAuth
}

func encodePrivateKey(key *ecdsa.PrivateKey) ([]byte, error) {
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal private key: %w", err)
	}
	return pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}), nil
}

func parseCertKey(certPEM, keyPEM []byte) (*x509.Certificate, *ecdsa.PrivateKey, error) {
	certBlock, _ := pem.Decode(certPEM)
	if certBlock == nil || certBlock.Type != "CERTIFICATE" {
		return nil, nil, fmt.Errorf("certificate PEM is invalid")
	}
	cert, err := x509.ParseCertificate(certBlock.Bytes)
	if err != nil {
		return nil, nil, err
	}
	keyBlock, _ := pem.Decode(keyPEM)
	if keyBlock == nil {
		return nil, nil, fmt.Errorf("private key PEM is invalid")
	}
	parsed, err := x509.ParsePKCS8PrivateKey(keyBlock.Bytes)
	if err != nil {
		ecKey, ecErr := x509.ParseECPrivateKey(keyBlock.Bytes)
		if ecErr != nil {
			return nil, nil, err
		}
		return cert, ecKey, nil
	}
	key, ok := parsed.(*ecdsa.PrivateKey)
	if !ok {
		return nil, nil, fmt.Errorf("private key is not ECDSA")
	}
	return cert, key, nil
}

func readPair(certPath, keyPath string) ([]byte, []byte, error) {
	certPEM, err := os.ReadFile(certPath)
	if err != nil {
		return nil, nil, err
	}
	keyPEM, err := os.ReadFile(keyPath)
	if err != nil {
		return nil, nil, err
	}
	if len(certPEM) == 0 || len(keyPEM) == 0 {
		return nil, nil, fmt.Errorf("empty cert or key")
	}
	return certPEM, keyPEM, nil
}

func writeFile(path string, data []byte, mode os.FileMode) error {
	if err := os.WriteFile(path, data, mode); err != nil {
		return fmt.Errorf("failed to write %s: %w", filepath.Base(path), err)
	}
	if err := os.Chmod(path, mode); err != nil && !chmodUnsupported() {
		return fmt.Errorf("failed to set permissions on %s: %w", filepath.Base(path), err)
	}
	return nil
}

func chmodUnsupported() bool {
	return runtime.GOOS == "windows"
}

func loadCACert(path string) (*x509.Certificate, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	block, _ := pem.Decode(raw)
	if block == nil || block.Type != "CERTIFICATE" {
		return nil, os.ErrInvalid
	}
	return x509.ParseCertificate(block.Bytes)
}

// CAFingerprint is a hex SHA-256 of the CA DER, for idempotent trust checks.
func CAFingerprint(cert *x509.Certificate) string {
	if cert == nil {
		return ""
	}
	sum := sha256.Sum256(cert.Raw)
	return fmt.Sprintf("%x", sum[:])
}

// CertificatesMatch reports whether haystack PEM includes want.
func CertificatesMatch(want *x509.Certificate, haystack []byte) bool {
	if want == nil || len(haystack) == 0 {
		return false
	}
	rest := haystack
	for {
		var block *pem.Block
		block, rest = pem.Decode(rest)
		if block == nil {
			return false
		}
		if block.Type != "CERTIFICATE" {
			continue
		}
		got, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			continue
		}
		if got.Equal(want) {
			return true
		}
	}
}
