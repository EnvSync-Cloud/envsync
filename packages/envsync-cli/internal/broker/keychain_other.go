//go:build !darwin

package broker

// DefaultStore is process memory where the OS has no login keychain.
// It is not a file in the project directory.
func DefaultStore() CredStore {
	return NewMemoryStore()
}
