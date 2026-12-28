//go:build linux

package modelproxy

import (
	"io"
	"os"
	"os/exec"
)

func TrustRoot(caPath string) TrustResult {
	if _, err := os.Stat(caPath); err != nil {
		return failedTrust(caPath, "could not read local proxy CA")
	}

	if lookPath("trust") {
		cmd := exec.Command("trust", "anchor", caPath)
		cmd.Stdout = io.Discard
		cmd.Stderr = io.Discard
		if err := cmd.Run(); err == nil {
			return trustedResult(caPath, "p11-kit trust store")
		}
	}

	dest := "/usr/local/share/ca-certificates/envsync-local-proxy.crt"
	if writeErr := copyFile(caPath, dest, 0o644); writeErr == nil {
		if lookPath("update-ca-certificates") {
			cmd := exec.Command("update-ca-certificates")
			cmd.Stdout = io.Discard
			cmd.Stderr = io.Discard
			if err := cmd.Run(); err == nil {
				return trustedResult(caPath, "system CA store (update-ca-certificates)")
			}
		}
		if lookPath("update-ca-trust") {
			cmd := exec.Command("update-ca-trust")
			cmd.Stdout = io.Discard
			cmd.Stderr = io.Discard
			if err := cmd.Run(); err == nil {
				return trustedResult(caPath, "system CA store (update-ca-trust)")
			}
		}
	}

	return skippedTrust(caPath, linuxTrustHint(caPath))
}

func lookPath(name string) bool {
	_, err := exec.LookPath(name)
	return err == nil
}

func copyFile(src, dest string, mode os.FileMode) error {
	data, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	return os.WriteFile(dest, data, mode)
}
