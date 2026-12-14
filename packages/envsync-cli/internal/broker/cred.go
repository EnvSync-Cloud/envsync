package broker

import (
	"sort"
	"sync"
)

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

// injectKeys is the cached decision for one host and path. It keeps only the
// injected header and query parameter names plus non-secret metadata. The
// values live in the durable store and are read back per request. Nothing from
// a request's own query string is cached, so a later request can never replay
// it.
type injectKeys struct {
	Matched     bool
	MITM        bool
	Integration string
	Headers     []string
	Query       []string
}

// HostCredManager keeps a hot cache in front of the store.
// Close deletes every item this process wrote.
type HostCredManager struct {
	store    CredStore
	mu       sync.Mutex
	hot      map[string]string
	injects  map[string]injectKeys
	accounts []string
}

func NewHostCredManager(store CredStore) *HostCredManager {
	return &HostCredManager{
		store:   store,
		hot:     map[string]string{},
		injects: map[string]injectKeys{},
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

func sortedNames(values map[string]string) []string {
	names := make([]string, 0, len(values))
	for name := range values {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

// rebuild materialises a cached decision from the durable store. A missing
// value is a cache miss: the caller refetches and re-stores.
func (m *HostCredManager) rebuild(key string, entry injectKeys) (InjectResult, bool, error) {
	result := InjectResult{
		Matched:     entry.Matched,
		MITM:        entry.MITM,
		Integration: entry.Integration,
		Headers:     map[string]string{},
		Query:       map[string]string{},
	}
	for _, name := range entry.Headers {
		value, ok, err := m.store.Get("hdr:" + key + ":" + name)
		if err != nil {
			return InjectResult{}, false, err
		}
		if !ok {
			return InjectResult{}, false, nil
		}
		result.Headers[name] = value
	}
	for _, name := range entry.Query {
		value, ok, err := m.store.Get("qry:" + key + ":" + name)
		if err != nil {
			return InjectResult{}, false, err
		}
		if !ok {
			return InjectResult{}, false, nil
		}
		result.Query[name] = value
	}
	return result, true, nil
}

// RememberInject caches a matched decision so a later request for the same
// host and path does not call the API again. The cache holds the injected
// header and query parameter names only; values stay in the durable store.
func (m *HostCredManager) RememberInject(key string, fetch func() (InjectResult, error)) (InjectResult, error) {
	m.mu.Lock()
	entry, cached := m.injects[key]
	m.mu.Unlock()
	if cached {
		result, ok, err := m.rebuild(key, entry)
		if err != nil {
			return InjectResult{}, err
		}
		if ok {
			return result, nil
		}
		m.mu.Lock()
		delete(m.injects, key)
		m.mu.Unlock()
	}
	result, err := fetch()
	if err != nil || result.PendingAuth {
		return result, err
	}
	next := injectKeys{
		Matched:     result.Matched,
		MITM:        result.MITM,
		Integration: result.Integration,
		Headers:     sortedNames(result.Headers),
		Query:       sortedNames(result.Query),
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if existing, ok := m.injects[key]; ok {
		if rebuilt, found, err := m.rebuild(key, existing); err == nil && found {
			return rebuilt, nil
		}
	}
	for name, value := range result.Headers {
		account := "hdr:" + key + ":" + name
		if err := m.store.Put(account, value); err != nil {
			return InjectResult{}, err
		}
		m.accounts = append(m.accounts, account)
		m.hot[account] = value
	}
	for name, value := range result.Query {
		account := "qry:" + key + ":" + name
		if err := m.store.Put(account, value); err != nil {
			return InjectResult{}, err
		}
		m.accounts = append(m.accounts, account)
		m.hot[account] = value
	}
	m.injects[key] = next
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
	m.injects = map[string]injectKeys{}
	return first
}
