package handlers

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/modelproxy"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
)

type fakeListProviders struct {
	rows []domain.ModelProvider
	err  error
}

func (f fakeListProviders) Execute(context.Context) ([]domain.ModelProvider, error) {
	return f.rows, f.err
}

type stubAddr struct{}

func (stubAddr) Network() string { return "tcp" }
func (stubAddr) String() string  { return "127.0.0.1:14447" }

func testModelHandler(t *testing.T, rows []domain.ModelProvider) *ModelHandler {
	t.Helper()
	return &ModelHandler{
		list:       fakeListProviders{rows: rows},
		formatter:  formatters.NewModelFormatter(),
		certsDir:   func() (string, error) { return t.TempDir(), nil },
		backendURL: func() string { return "http://api.example:4000" },
		orgID:      func() string { return "org-1" },
		transport:  func() http.RoundTripper { return nil },
		trust:      func(string) modelproxy.TrustResult { return modelproxy.TrustResult{Trusted: true, Status: "test"} },
		serve: func(_ context.Context, cfg modelproxy.ServerConfig) error {
			if cfg.OnListen != nil {
				cfg.OnListen(stubAddr{})
			}
			return nil
		},
	}
}

func TestModelListTableAndJSON(t *testing.T) {
	h := testModelHandler(t, []domain.ModelProvider{{
		ID:            "gw-1",
		Name:          "openai-rearch-model",
		Provider:      "openai",
		AllowedModels: []string{"gpt-4o-mini"},
		Status:        "default",
	}})
	out, _, err := runCLI(t, flagSpec{bools: []string{"json"}}, h.List)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, "openai-rearch-model") || !strings.Contains(out, "NAME") {
		t.Fatalf("table = %q", out)
	}

	out, _, err = runCLI(t, flagSpec{bools: []string{"json"}}, h.List, "--json")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, `"name": "openai-rearch-model"`) {
		t.Fatalf("json = %q", out)
	}
}

func TestModelUpValidatesProxyAndProvider(t *testing.T) {
	h := testModelHandler(t, []domain.ModelProvider{{
		ID: "gw-1", Name: "openai-rearch-model", Provider: "openai",
	}})
	spec := flagSpec{
		bools: []string{"json", "no-trust", "skip-keychain"},
		strs:  []string{"proxy", "provider"},
	}

	_, errOut, err := runCLI(t, spec, h.Up, "--provider", "openai-rearch-model", "--proxy", "http://localhost:14447")
	if err == nil || !strings.Contains(errOut, "https") {
		t.Fatalf("http proxy: err=%v errOut=%q", err, errOut)
	}

	_, errOut, err = runCLI(t, spec, h.Up, "--provider", "missing", "--proxy", "https://localhost:14447")
	if err == nil || !strings.Contains(errOut, "was not found") {
		t.Fatalf("missing provider: err=%v errOut=%q", err, errOut)
	}

	var served bool
	h.serve = func(_ context.Context, cfg modelproxy.ServerConfig) error {
		served = true
		if cfg.OnListen != nil {
			cfg.OnListen(stubAddr{})
		}
		if cfg.Material == nil || cfg.Handler == nil {
			t.Fatal("missing material or handler")
		}
		proxyHandler, ok := cfg.Handler.(*modelproxy.Handler)
		if !ok || proxyHandler.GatewayID != "gw-1" || proxyHandler.Provider != "openai-rearch-model" {
			t.Fatalf("selector = %#v", cfg.Handler)
		}
		return nil
	}
	out, errOut, err := runCLI(t, spec, h.Up, "--provider", "openai-rearch-model", "--proxy", "https://localhost:14447", "--no-trust")
	if err != nil {
		t.Fatalf("up: %v %s", err, errOut)
	}
	if !served {
		t.Fatal("serve was not called")
	}
	if !strings.Contains(out, "OPENAI_BASE_URL=https://localhost:14447/v1") {
		t.Fatalf("banner = %q", out)
	}
	if !strings.Contains(out, "NODE_EXTRA_CA_CERTS=") {
		t.Fatalf("expected CA hint in %q", out)
	}
}
