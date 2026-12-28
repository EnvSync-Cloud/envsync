//go:build !darwin && !linux && !windows

package modelproxy

func TrustRoot(caPath string) TrustResult {
	return skippedTrust(caPath, "OS keychain trust is not implemented on this platform")
}
