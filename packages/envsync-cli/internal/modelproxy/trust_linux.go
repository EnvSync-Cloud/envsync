//go:build linux

package modelproxy

import (
	"os"
	"os/exec"
)

func TrustRoot(caPath string) TrustResult {
	home, _ := os.UserHomeDir()
	return trustRootLinux(caPath, linuxTrustDeps{
		home:     home,
		lookPath: lookPath,
		run: func(args ...string) ([]byte, error) {
			if len(args) == 0 {
				return nil, os.ErrInvalid
			}
			cmd := exec.Command(args[0], args[1:]...)
			return cmd.CombinedOutput()
		},
		stat:     os.Stat,
		mkdirAll: os.MkdirAll,
	})
}

func lookPath(name string) bool {
	_, err := exec.LookPath(name)
	return err == nil
}
