//go:build windows

package modelproxy

import (
	"io"
	"os"
	"os/exec"
	"strings"
)

func TrustRoot(caPath string) TrustResult {
	if _, err := os.Stat(caPath); err != nil {
		return failedTrust(caPath, "could not read local proxy CA")
	}

	verify := exec.Command("certutil", "-user", "-verifystore", "Root", caCommonName)
	verify.Stdout = io.Discard
	verify.Stderr = io.Discard
	if err := verify.Run(); err == nil {
		return trustedResult(caPath, "Windows user Root store (already trusted)")
	}

	cmd := exec.Command("certutil", "-user", "-addstore", "Root", caPath)
	out, err := cmd.CombinedOutput()
	if err != nil {
		_ = out
		return failedTrust(caPath, "Windows user Root store trust failed")
	}
	if strings.Contains(strings.ToLower(string(out)), "error") {
		return failedTrust(caPath, "Windows user Root store trust failed")
	}
	return trustedResult(caPath, "Windows user Root store")
}
