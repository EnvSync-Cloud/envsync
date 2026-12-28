//go:build darwin

package modelproxy

import (
	"crypto/x509"
	"encoding/pem"
	"io"
	"os"
	"os/exec"
	"path/filepath"
)

func TrustRoot(caPath string) TrustResult {
	cert, err := loadCACert(caPath)
	if err != nil {
		return failedTrust(caPath, "could not read local proxy CA")
	}
	keychain := loginKeychainPath()
	if alreadyTrustedDarwin(cert, keychain) {
		return trustedResult(caPath, "macOS login keychain (already trusted)")
	}

	args := []string{"add-trusted-cert", "-r", "trustRoot"}
	if keychain != "" {
		args = append(args, "-k", keychain)
	}
	args = append(args, caPath)
	cmd := exec.Command("security", args...)
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	if err := cmd.Run(); err != nil {
		return failedTrust(caPath, "macOS login keychain trust failed")
	}
	return trustedResult(caPath, "macOS login keychain")
}

func loginKeychainPath() string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return ""
	}
	db := filepath.Join(home, "Library", "Keychains", "login.keychain-db")
	if _, err := os.Stat(db); err == nil {
		return db
	}
	legacy := filepath.Join(home, "Library", "Keychains", "login.keychain")
	if _, err := os.Stat(legacy); err == nil {
		return legacy
	}
	return db
}

func alreadyTrustedDarwin(want *x509.Certificate, keychain string) bool {
	args := []string{"find-certificate", "-c", caCommonName, "-a", "-p"}
	if keychain != "" {
		args = append(args, keychain)
	}
	cmd := exec.Command("security", args...)
	out, err := cmd.Output()
	if err != nil {
		return false
	}
	return CertificatesMatch(want, out)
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
