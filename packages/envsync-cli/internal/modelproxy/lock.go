package modelproxy

import "errors"

// errCertLockBusy means another process holds the certificate directory lock.
var errCertLockBusy = errors.New("local proxy certificate lock is busy")

const certLockFile = ".local-proxy.lock"

// acquireCertLock blocks until this process holds the cross-process certificate
// lock. The lock must cover CA and leaf creation together; an in-process mutex
// does not stop two `model up` processes from writing different generations.
func acquireCertLock(dir string) (func(), error) {
	return lockCertDir(dir, false)
}
