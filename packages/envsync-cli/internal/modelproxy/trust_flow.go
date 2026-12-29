package modelproxy

import (
	"crypto/sha1"
	"crypto/x509"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
)

type commandFunc func(args ...string) ([]byte, error)

func trustRootDarwin(caPath string, run commandFunc) TrustResult {
	cert, err := loadCACert(caPath)
	if err != nil {
		return failedTrust(caPath, "could not read local proxy CA")
	}
	if darwinTrustCurrent(cert, caPath, run) {
		return trustedResult(caPath, "macOS login keychain (already trusted)")
	}

	args := []string{"add-trusted-cert", "-r", "trustRoot"}
	if keychain := loginKeychainPath(); keychain != "" {
		args = append(args, "-k", keychain)
	}
	args = append(args, caPath)
	if _, err := run(args...); err != nil {
		return failedTrust(caPath, "macOS login keychain trust failed")
	}
	return trustedResult(caPath, "macOS login keychain")
}

// darwinTrustCurrent is true only when this certificate is present and
// verify-cert accepts it. find-certificate lists items without trust policy,
// so a cert set to Never Trust, or an older CA with the same name, must not
// count as already trusted.
func darwinTrustCurrent(cert *x509.Certificate, caPath string, run commandFunc) bool {
	args := []string{"find-certificate", "-c", caCommonName, "-a", "-p"}
	if keychain := loginKeychainPath(); keychain != "" {
		args = append(args, keychain)
	}
	out, err := run(args...)
	if err != nil || !CertificatesMatch(cert, out) {
		return false
	}
	// -l: the file is a CA, which verify-cert otherwise rejects as a leaf.
	// -L: do not fetch issuers. The local proxy CA is self-signed.
	if _, err := run("verify-cert", "-L", "-l", "-c", caPath, "-p", "basic"); err != nil {
		return false
	}
	return true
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

type linuxTrustDeps struct {
	home     string
	lookPath func(string) bool
	run      commandFunc
	stat     func(string) (os.FileInfo, error)
	mkdirAll func(string, os.FileMode) error
}

func trustRootLinux(caPath string, deps linuxTrustDeps) TrustResult {
	if deps.stat == nil {
		deps.stat = os.Stat
	}
	if _, err := deps.stat(caPath); err != nil {
		return failedTrust(caPath, "could not read local proxy CA")
	}
	cert, err := loadCACert(caPath)
	if err != nil {
		return failedTrust(caPath, "could not read local proxy CA")
	}
	if deps.home == "" || deps.lookPath == nil || !deps.lookPath("certutil") || deps.run == nil {
		return skippedTrust(caPath, linuxTrustHint(caPath))
	}

	db := filepath.Join(deps.home, ".pki", "nssdb")
	if err := ensureUserNSSDB(db, deps); err != nil {
		return skippedTrust(caPath, linuxTrustHint(caPath))
	}
	if pemOut, err := deps.run("certutil", "-L", "-d", nssDB(db), "-n", caCommonName, "-a"); err == nil && CertificatesMatch(cert, pemOut) {
		return trustedResult(caPath, "user NSS database (already trusted)")
	}
	// The shared nickname can still point at a previous CA. Replace that
	// user-scoped entry instead of reporting the old certificate as trusted.
	_, _ = deps.run("certutil", "-D", "-d", nssDB(db), "-n", caCommonName)
	if _, err := deps.run("certutil", "-A", "-d", nssDB(db), "-t", "C,,", "-n", caCommonName, "-i", caPath); err != nil {
		return skippedTrust(caPath, linuxTrustHint(caPath))
	}
	return trustedResult(caPath, "user NSS database")
}

func ensureUserNSSDB(db string, deps linuxTrustDeps) error {
	if deps.mkdirAll != nil {
		if err := deps.mkdirAll(filepath.Dir(db), 0o700); err != nil {
			return err
		}
	}
	if _, err := deps.run("certutil", "-d", nssDB(db), "-L"); err == nil {
		return nil
	}
	if _, err := deps.run("certutil", "-N", "-d", nssDB(db), "--empty-password"); err != nil {
		return err
	}
	return nil
}

func nssDB(db string) string {
	return "sql:" + db
}

func trustRootWindows(caPath string, run commandFunc) TrustResult {
	cert, err := loadCACert(caPath)
	if err != nil {
		return failedTrust(caPath, "could not read local proxy CA")
	}
	dump, err := run("certutil", "-user", "-store", "Root")
	if err == nil && windowsRootContains(dump, cert) {
		return trustedResult(caPath, "Windows user Root store (already trusted)")
	}

	out, err := run("certutil", "-user", "-addstore", "Root", caPath)
	if err != nil || strings.Contains(strings.ToLower(string(out)), "error") {
		return failedTrust(caPath, "Windows user Root store trust failed")
	}
	return trustedResult(caPath, "Windows user Root store")
}

func windowsRootContains(dump []byte, cert *x509.Certificate) bool {
	if cert == nil || len(dump) == 0 {
		return false
	}
	sum := sha1.Sum(cert.Raw)
	want := hex.EncodeToString(sum[:])
	for _, line := range strings.Split(string(dump), "\n") {
		line = strings.TrimSpace(line)
		lower := strings.ToLower(line)
		const prefix = "cert hash(sha1):"
		if !strings.HasPrefix(lower, prefix) {
			continue
		}
		raw := strings.TrimSpace(line[len(prefix):])
		got := strings.ToLower(strings.ReplaceAll(raw, " ", ""))
		if got == want {
			return true
		}
	}
	return false
}
