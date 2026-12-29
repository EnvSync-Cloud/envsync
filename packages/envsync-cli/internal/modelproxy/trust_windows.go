//go:build windows

package modelproxy

import "os/exec"

func TrustRoot(caPath string) TrustResult {
	return trustRootWindows(caPath, runCertutil)
}

func runCertutil(args ...string) ([]byte, error) {
	if len(args) == 0 {
		return nil, exec.ErrNotFound
	}
	cmd := exec.Command(args[0], args[1:]...)
	return cmd.CombinedOutput()
}
