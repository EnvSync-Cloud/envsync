//go:build darwin

package broker

import (
	"fmt"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
)

// KeychainStore writes generic passwords into the login keychain.
// The service name is unique to this process so Close can delete only those items.
// keychain is empty in DefaultStore. Tests set it to a temporary keychain file.
type KeychainStore struct {
	service  string
	keychain string
}

func DefaultStore() CredStore {
	// ENVSYNC_BROKER_KEYCHAIN selects a keychain file. Empty uses the login keychain.
	return &KeychainStore{
		service:  "envsync-broker-" + strconv.Itoa(os.Getpid()),
		keychain: strings.TrimSpace(os.Getenv("ENVSYNC_BROKER_KEYCHAIN")),
	}
}

func (s *KeychainStore) Put(account, secret string) error {
	cmd, err := keychainPutCommand(s.service, account, secret, s.keychain)
	if err != nil {
		return err
	}
	if err := cmd.Run(); err != nil {
		_ = s.Delete(account)
		return fmt.Errorf("keychain write failed")
	}
	got, ok, err := s.read(account)
	if err != nil || !ok || !secretStored(secret, got) {
		_ = s.Delete(account)
		return fmt.Errorf("keychain did not store the secret")
	}
	return nil
}

func (s *KeychainStore) Get(account string) (string, bool, error) {
	value, ok, err := s.read(account)
	if err != nil || !ok || value == "" {
		return "", false, nil
	}
	return value, true, nil
}

// read returns the keychain password, including an empty one.
// Get treats empty as missing, so Put must not use Get to check a write.
func (s *KeychainStore) read(account string) (string, bool, error) {
	args := []string{"find-generic-password", "-s", s.service, "-a", account, "-w"}
	if s.keychain != "" {
		args = append(args, s.keychain)
	}
	cmd := exec.Command(securityBin, args...)
	out, err := cmd.Output()
	if err != nil {
		return "", false, err
	}
	if len(out) > 0 && out[len(out)-1] == '\n' {
		out = out[:len(out)-1]
	}
	return string(out), true, nil
}

func (s *KeychainStore) Delete(account string) error {
	args := []string{"delete-generic-password", "-s", s.service, "-a", account}
	if s.keychain != "" {
		args = append(args, s.keychain)
	}
	cmd := exec.Command(securityBin, args...)
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	return cmd.Run()
}
