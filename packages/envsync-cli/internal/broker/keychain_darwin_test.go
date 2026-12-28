//go:build darwin

package broker

import (
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const testKeychainPassword = "test-keychain-password"

func TestDefaultStoreReadsBrokerKeychainEnv(t *testing.T) {
	t.Setenv("ENVSYNC_BROKER_KEYCHAIN", "/tmp/envsync-broker-test.keychain-db")
	store, ok := DefaultStore().(*KeychainStore)
	if !ok {
		t.Fatal("default store is not a keychain store")
	}
	if store.keychain != "/tmp/envsync-broker-test.keychain-db" {
		t.Fatal("ENVSYNC_BROKER_KEYCHAIN was not used")
	}
	t.Setenv("ENVSYNC_BROKER_KEYCHAIN", "  ")
	cleared, ok := DefaultStore().(*KeychainStore)
	if !ok || cleared.keychain != "" {
		t.Fatal("a blank ENVSYNC_BROKER_KEYCHAIN must keep the login keychain")
	}
}

func TestKeychainStoreRoundTrip(t *testing.T) {
	path := useTempKeychain(t)
	store := &KeychainStore{service: "envsync-broker-test", keychain: path}

	account := "acct \"quote\" and \\slash"
	secret := strings.Repeat("k", 200)
	if err := store.Put(account, secret); err != nil {
		t.Fatal(err)
	}
	got, ok, err := store.Get(account)
	if err != nil || !ok || got != secret {
		t.Fatal("round trip mismatch")
	}

	nlAccount := "nl"
	nlSecret := "a\nb"
	if err := store.Put(nlAccount, nlSecret); err != nil {
		t.Fatal(err)
	}
	raw, ok, err := store.read(nlAccount)
	if err != nil || !ok || !secretStored(nlSecret, raw) {
		t.Fatal("newline secret readback mismatch")
	}

	if err := store.Put("empty-acct", ""); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := store.Get("empty-acct"); ok {
		t.Fatal("empty secret was visible through Get")
	}

	if err := store.Put("bad\nname", "x"); err == nil {
		t.Fatal("newline account accepted")
	}
	if _, ok, _ := store.Get("bad"); ok {
		t.Fatal("newline account was stored")
	}

	big := strings.Repeat("b", 2000)
	if err := store.Put("big", big); err != nil {
		if _, ok, _ := store.Get("big"); ok {
			t.Fatal("failed write left an item")
		}
	} else if got, ok, err := store.Get("big"); err != nil || !ok || got != big {
		t.Fatal("large secret mismatch")
	}

	if err := store.Delete(account); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := store.Get(account); ok {
		t.Fatal("deleted secret still present")
	}
}

func useTempKeychain(t *testing.T) string {
	t.Helper()
	if _, err := os.Stat(securityBin); err != nil {
		t.Skip(err)
	}
	savedDefault, err := exec.Command(securityBin, "default-keychain").Output()
	if err != nil {
		t.Fatal(err)
	}
	savedList, err := exec.Command(securityBin, "list-keychains", "-d", "user").Output()
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "test.keychain-db")
	t.Cleanup(func() {
		cmd := exec.Command(securityBin, "delete-keychain", path)
		cmd.Stdout = io.Discard
		cmd.Stderr = io.Discard
		_ = cmd.Run()
		restoreUserKeychains(t, savedDefault, savedList)
	})
	securityQuiet(t, "create-keychain", "-p", testKeychainPassword, path)
	securityQuiet(t, "unlock-keychain", "-p", testKeychainPassword, path)
	cmd := exec.Command(securityBin, "set-keychain-settings", path)
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	_ = cmd.Run()
	return path
}

func securityQuiet(t *testing.T, args ...string) {
	t.Helper()
	cmd := exec.Command(securityBin, args...)
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	if err := cmd.Run(); err != nil {
		t.Fatalf("security %s failed", args[0])
	}
}

func restoreUserKeychains(t *testing.T, savedDefault, savedList []byte) {
	t.Helper()
	if defaults := keychainPaths(savedDefault); len(defaults) == 1 {
		cmd := exec.Command(securityBin, "default-keychain", "-s", defaults[0])
		cmd.Stdout = io.Discard
		cmd.Stderr = io.Discard
		if err := cmd.Run(); err != nil {
			t.Errorf("restore default keychain: %v", err)
		}
	}
	if list := keychainPaths(savedList); len(list) > 0 {
		args := append([]string{"list-keychains", "-d", "user", "-s"}, list...)
		cmd := exec.Command(securityBin, args...)
		cmd.Stdout = io.Discard
		cmd.Stderr = io.Discard
		if err := cmd.Run(); err != nil {
			t.Errorf("restore keychain search list: %v", err)
		}
	}
}

func keychainPaths(out []byte) []string {
	var paths []string
	for _, line := range strings.Split(string(out), "\n") {
		line = strings.TrimSpace(line)
		if len(line) >= 2 && line[0] == '"' && line[len(line)-1] == '"' {
			line = line[1 : len(line)-1]
		}
		if line != "" {
			paths = append(paths, line)
		}
	}
	return paths
}
