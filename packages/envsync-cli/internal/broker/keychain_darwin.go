//go:build darwin

package broker

import (
	"os"
	"os/exec"
	"strconv"
)

// KeychainStore writes generic passwords into the login keychain.
// The service name is unique to this process so Close can delete only those items.
type KeychainStore struct {
	service string
}

func DefaultStore() CredStore {
	return &KeychainStore{service: "envsync-broker-" + strconv.Itoa(os.Getpid())}
}

func (s *KeychainStore) Put(account, secret string) error {
	cmd := exec.Command("security", "add-generic-password", "-U", "-s", s.service, "-a", account, "-w", secret)
	return cmd.Run()
}

func (s *KeychainStore) Get(account string) (string, bool, error) {
	cmd := exec.Command("security", "find-generic-password", "-s", s.service, "-a", account, "-w")
	out, err := cmd.Output()
	if err != nil {
		return "", false, nil
	}
	value := string(out)
	if len(value) > 0 && value[len(value)-1] == '\n' {
		value = value[:len(value)-1]
	}
	return value, value != "", nil
}

func (s *KeychainStore) Delete(account string) error {
	cmd := exec.Command("security", "delete-generic-password", "-s", s.service, "-a", account)
	return cmd.Run()
}
