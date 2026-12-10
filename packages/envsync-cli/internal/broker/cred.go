package broker

import "sync"

// CredStore is the durable copy for one broker process.
// The macOS implementation is the login keychain. Tests use a memory store.
type CredStore interface {
	Put(account, secret string) error
	Get(account string) (string, bool, error)
	Delete(account string) error
}

type MemoryStore struct {
	mu    sync.Mutex
	items map[string]string
}

func NewMemoryStore() *MemoryStore {
	return &MemoryStore{items: map[string]string{}}
}

func (s *MemoryStore) Put(account, secret string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.items[account] = secret
	return nil
}

func (s *MemoryStore) Get(account string) (string, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	value, ok := s.items[account]
	return value, ok, nil
}

func (s *MemoryStore) Delete(account string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.items, account)
	return nil
}

func (s *MemoryStore) Len() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.items)
}

// HostCredManager keeps a hot cache in front of the store.
// Close deletes every item this process wrote.
type HostCredManager struct {
	store    CredStore
	mu       sync.Mutex
	hot      map[string]string
	injects  map[string]InjectResult
	accounts []string
}

func NewHostCredManager(store CredStore) *HostCredManager {
	return &HostCredManager{
		store:   store,
		hot:     map[string]string{},
		injects: map[string]InjectResult{},
	}
}

func (m *HostCredManager) Put(account, secret string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := m.hot[account]; ok {
		return nil
	}
	if current, ok, err := m.store.Get(account); err != nil {
		return err
	} else if ok {
		m.hot[account] = current
		return nil
	}
	if err := m.store.Put(account, secret); err != nil {
		return err
	}
	m.accounts = append(m.accounts, account)
	m.hot[account] = secret
	return nil
}

func (m *HostCredManager) Get(account string) (string, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if value, ok := m.hot[account]; ok {
		return value, true, nil
	}
	value, ok, err := m.store.Get(account)
	if err != nil || !ok {
		return "", ok, err
	}
	m.hot[account] = value
	return value, true, nil
}

// RememberInject caches a matched decision so a later request for the same
// host and path does not call the API again.
func (m *HostCredManager) RememberInject(key string, fetch func() (InjectResult, error)) (InjectResult, error) {
	m.mu.Lock()
	if cached, ok := m.injects[key]; ok {
		m.mu.Unlock()
		return cached, nil
	}
	m.mu.Unlock()
	result, err := fetch()
	if err != nil || result.PendingAuth {
		return result, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if cached, ok := m.injects[key]; ok {
		return cached, nil
	}
	for name, value := range result.Headers {
		account := "hdr:" + key + ":" + name
		if err := m.store.Put(account, value); err != nil {
			return InjectResult{}, err
		}
		m.accounts = append(m.accounts, account)
		m.hot[account] = value
	}
	m.injects[key] = result
	return result, nil
}

func (m *HostCredManager) EnvMap(values map[string]string) (map[string]string, error) {
	out := map[string]string{}
	for name, value := range values {
		if err := m.Put("env:"+name, value); err != nil {
			return nil, err
		}
		stored, _, err := m.Get("env:" + name)
		if err != nil {
			return nil, err
		}
		out[name] = stored
	}
	return out, nil
}

func (m *HostCredManager) Close() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	var first error
	for _, account := range m.accounts {
		if err := m.store.Delete(account); err != nil && first == nil {
			first = err
		}
	}
	m.accounts = nil
	m.hot = map[string]string{}
	m.injects = map[string]InjectResult{}
	return first
}
