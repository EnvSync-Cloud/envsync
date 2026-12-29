package modelproxy

import "strings"

// TrustResult is the outcome of installing the local proxy CA into the OS store.
type TrustResult struct {
	Trusted bool
	Skipped bool
	Status  string
	Hint    bool
	CAPath  string
}

func skippedTrust(caPath, status string) TrustResult {
	return TrustResult{
		Skipped: true,
		Hint:    true,
		CAPath:  caPath,
		Status:  status,
	}
}

func failedTrust(caPath, status string) TrustResult {
	return TrustResult{
		Trusted: false,
		Hint:    true,
		CAPath:  caPath,
		Status:  status,
	}
}

func trustedResult(caPath, status string) TrustResult {
	return TrustResult{
		Trusted: true,
		CAPath:  caPath,
		Status:  status,
	}
}

func linuxTrustHint(caPath string) string {
	var b strings.Builder
	b.WriteString("OS CA store was not updated. As root you can install the CA with:\n")
	b.WriteString("  sudo cp " + posixSingleQuote(caPath) + " /usr/local/share/ca-certificates/envsync-local-proxy.crt\n")
	b.WriteString("  sudo update-ca-certificates\n")
	b.WriteString("Or set NODE_EXTRA_CA_CERTS and SSL_CERT_FILE to the CA path.")
	return b.String()
}

// posixSingleQuote wraps a value for a POSIX shell, including paths with spaces
// or embedded single quotes.
func posixSingleQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", `'"'"'`) + "'"
}
