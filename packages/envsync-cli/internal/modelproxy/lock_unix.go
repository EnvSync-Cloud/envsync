//go:build unix

package modelproxy

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
)

func lockCertDir(dir string, nonblock bool) (func(), error) {
	path := filepath.Join(dir, certLockFile)
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, fmt.Errorf("failed to open local proxy certificate lock: %w", err)
	}
	if err := os.Chmod(path, 0o600); err != nil && !chmodUnsupported() {
		_ = file.Close()
		return nil, fmt.Errorf("failed to set local proxy certificate lock permissions: %w", err)
	}

	flags := syscall.LOCK_EX
	if nonblock {
		flags |= syscall.LOCK_NB
	}
	if err := syscall.Flock(int(file.Fd()), flags); err != nil {
		_ = file.Close()
		if nonblock && (errors.Is(err, syscall.EAGAIN) || errors.Is(err, syscall.EWOULDBLOCK)) {
			return nil, errCertLockBusy
		}
		return nil, fmt.Errorf("failed to lock local proxy certificates: %w", err)
	}
	return func() {
		_ = syscall.Flock(int(file.Fd()), syscall.LOCK_UN)
		_ = file.Close()
	}, nil
}
