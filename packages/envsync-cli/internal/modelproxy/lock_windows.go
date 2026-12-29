//go:build windows

package modelproxy

import (
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"unsafe"
)

const (
	lockfileExclusiveLock   = 0x00000002
	lockfileFailImmediately = 0x00000001
)

var (
	kernel32         = syscall.NewLazyDLL("kernel32.dll")
	procLockFileEx   = kernel32.NewProc("LockFileEx")
	procUnlockFileEx = kernel32.NewProc("UnlockFileEx")
)

func lockCertDir(dir string, nonblock bool) (func(), error) {
	path := filepath.Join(dir, certLockFile)
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, fmt.Errorf("failed to open local proxy certificate lock: %w", err)
	}

	flags := uintptr(lockfileExclusiveLock)
	if nonblock {
		flags |= lockfileFailImmediately
	}
	var overlapped syscall.Overlapped
	r1, _, callErr := procLockFileEx.Call(
		file.Fd(),
		flags,
		0,
		1,
		0,
		uintptr(unsafe.Pointer(&overlapped)),
	)
	if r1 == 0 {
		_ = file.Close()
		if nonblock && isWindowsLockBusy(callErr) {
			return nil, errCertLockBusy
		}
		if callErr == nil {
			return nil, fmt.Errorf("failed to lock local proxy certificates")
		}
		return nil, fmt.Errorf("failed to lock local proxy certificates: %w", callErr)
	}
	return func() {
		var unlockOverlapped syscall.Overlapped
		_, _, _ = procUnlockFileEx.Call(
			file.Fd(),
			0,
			1,
			0,
			uintptr(unsafe.Pointer(&unlockOverlapped)),
		)
		_ = file.Close()
	}, nil
}

func isWindowsLockBusy(err error) bool {
	errno, ok := err.(syscall.Errno)
	// ERROR_LOCK_VIOLATION (33): try-lock returns it when another process holds the byte range.
	return ok && errno == 33
}
