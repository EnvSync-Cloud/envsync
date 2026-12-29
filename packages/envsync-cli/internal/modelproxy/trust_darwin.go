//go:build darwin

package modelproxy

import "os/exec"

func TrustRoot(caPath string) TrustResult {
	return trustRootDarwin(caPath, runSecurity)
}

func runSecurity(args ...string) ([]byte, error) {
	cmd := exec.Command("security", args...)
	return cmd.CombinedOutput()
}
