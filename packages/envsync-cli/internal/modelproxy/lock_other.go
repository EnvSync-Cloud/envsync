//go:build !unix && !windows

package modelproxy

import "sync"

// Platforms without a file lock still serialize callers inside one process.
// macOS, Linux, and Windows use a kernel lock instead.
var fallbackCertLock sync.Mutex

func lockCertDir(_ string, nonblock bool) (func(), error) {
	if nonblock {
		if !fallbackCertLock.TryLock() {
			return nil, errCertLockBusy
		}
		return fallbackCertLock.Unlock, nil
	}
	fallbackCertLock.Lock()
	return fallbackCertLock.Unlock, nil
}
