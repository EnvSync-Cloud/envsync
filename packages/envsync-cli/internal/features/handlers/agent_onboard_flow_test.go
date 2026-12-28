package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/constants"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	inituc "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/init"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/onboard"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/tui/factory"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
)

type flowAuth struct{}

func (flowAuth) InitiateLogin(context.Context) (*domain.LoginCredentials, error) {
	return nil, errors.New("unused")
}
func (flowAuth) PollForToken(context.Context, *domain.LoginCredentials) (*domain.AccessToken, error) {
	return nil, errors.New("unused")
}
func (flowAuth) Whoami(context.Context) (*domain.UserInfo, error) {
	return nil, errors.New("not logged in")
}
func (flowAuth) CompleteLogin(context.Context, *domain.LoginCredentials) (*domain.AccessToken, error) {
	return &domain.AccessToken{Token: "cli-token", TokenType: "DPoP", ExpiresAt: time.Now().Add(time.Hour)}, nil
}
func (flowAuth) SaveToken(*domain.AccessToken, *domain.LoginCredentials) error { return nil }
func (flowAuth) SwitchOrg(string) error                                        { return nil }
func (flowAuth) Logout(context.Context) error                                  { return nil }

type flowApps struct {
	apps []domain.Application
}

func (f *flowApps) CreateApp(_ context.Context, app *domain.Application) (domain.Application, error) {
	return *app, nil
}
func (f *flowApps) GetAppByID(context.Context, string) (domain.Application, error) {
	return domain.Application{}, errors.New("unused")
}
func (f *flowApps) GetAllApps(context.Context) ([]domain.Application, error) { return f.apps, nil }
func (f *flowApps) DeleteApp(context.Context, domain.Application) error      { return nil }

type flowEnvs struct {
	envs []domain.EnvType
}

func (f *flowEnvs) CreateEnvType(context.Context, *domain.EnvType) (domain.EnvType, error) {
	return domain.EnvType{}, errors.New("unused")
}
func (f *flowEnvs) UpdateEnvType(context.Context, *domain.EnvType) (domain.EnvType, error) {
	return domain.EnvType{}, errors.New("unused")
}
func (f *flowEnvs) GetEnvTypeByID(context.Context, string) (domain.EnvType, error) {
	return domain.EnvType{}, errors.New("unused")
}
func (f *flowEnvs) GetEnvTypesByAppID(context.Context, string) ([]domain.EnvType, error) {
	return f.envs, nil
}
func (f *flowEnvs) DeleteEnvType(context.Context, string) error { return nil }

func TestAgentNonInteractiveOnboardFlow(t *testing.T) {
	silenceTTY(t)
	dir := t.TempDir()
	t.Chdir(dir)

	const pollSecret = "poll-secret"
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/onboard/sessions", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"session_id":  "ob_1",
			"poll_secret": pollSecret,
			"user_code":   "WDJB-MJHT",
			"browser_url": "http://localhost:8002/onboard?sid=ob_1",
			"poll_url":    "/api/onboard/sessions/ob_1",
			"expires_in":  900,
			"interval":    1,
			"cli_login": map[string]any{
				"device_code":               "device",
				"user_code":                 "WDJB-MJHT",
				"verification_uri_complete": "http://localhost/device",
				"expires_in":                900,
				"interval":                  1,
				"client_id":                 "envsync-cli",
				"token_url":                 "http://localhost/oauth/token",
			},
		})
	})
	mux.HandleFunc("GET /api/onboard/sessions/ob_1", func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("Authorization"); got != "Bearer "+pollSecret {
			http.Error(w, `{"error":"unauthorized","code":"ONBOARD_POLL_UNAUTHORIZED"}`, http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":     "pending_cli",
			"user_code":  "WDJB-MJHT",
			"expires_in": 800,
			"interval":   1,
			"org_name":   "Acme",
			"mcp": map[string]string{
				"url":       "https://mcp.envsync.cloud",
				"transport": "streamable-http",
				"auth":      "pending_oauth",
			},
		})
	})
	mux.HandleFunc("POST /api/onboard/sessions/ob_1/cli-ready", func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("Authorization"); got != "Bearer "+pollSecret {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"status": "completed"})
	})
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)

	onboardHandler := NewOnboardHandler(
		onboard.NewUseCaseWith(
			services.NewOnboardServiceWith(repository.NewOnboardRepositoryWithBaseURL(server.URL)),
			flowAuth{},
		),
		formatters.NewOnboardFormatter(),
	)
	out, errOut, err := runCLI(t, onboardSpec, onboardHandler.Onboard,
		"--json", "--no-browser", "--timeout", "10s", "--email", "ada@example.com")
	if err != nil {
		t.Fatalf("onboard: err=%v stderr=%q stdout=%q", err, errOut, out)
	}
	if !strings.Contains(out, `"session_id": "ob_1"`) {
		t.Fatalf("onboard json = %s", out)
	}
	requireMCPOrigin(t, mcpURLFromJSON(t, out))
	if strings.Contains(out, "access_token") || strings.Contains(out, pollSecret) {
		t.Fatalf("onboard json crossed token planes: %s", out)
	}

	created := domain.Application{ID: "app-1", Name: "billing-api", Description: "billing-api"}
	appHandler := NewAppHandler(&fakeCreateApp{execute: func(_ context.Context, app domain.Application) (*domain.Application, error) {
		if app.Name != "billing-api" {
			t.Fatalf("app name = %q", app.Name)
		}
		created.Name = app.Name
		created.Description = app.Description
		return &created, nil
	}}, &fakeDeleteApp{}, &fakeListApps{}, formatters.NewAppFormatter(), factory.NewAppFactory())
	out, errOut, err = runCLI(t, appCreateSpec, appHandler.Create, "--json", "--name", "billing-api")
	if err != nil {
		t.Fatalf("app create: err=%v stderr=%q stdout=%q", err, errOut, out)
	}
	if !strings.Contains(out, `"id": "app-1"`) || !strings.Contains(out, `"name": "billing-api"`) {
		t.Fatalf("app create json = %s", out)
	}

	envs := []domain.EnvType{{ID: "env-1", AppID: "app-1", Name: "Development", IsDefault: true}}
	initHandler := NewInitHandler(
		inituc.NewInitUseCaseWith(
			&flowApps{apps: []domain.Application{created}},
			&flowEnvs{envs: envs},
			factory.NewInitFactory(),
		),
		formatters.NewInitFormatter(),
	)
	out, errOut, err = runCLI(t, initSpec, initHandler.Init, "--json", "--app-id", "app-1", "--env-type-id", "env-1")
	if err != nil {
		t.Fatalf("init: err=%v stderr=%q stdout=%q", err, errOut, out)
	}
	if !strings.Contains(out, `"path": "envsyncrc.toml"`) {
		t.Fatalf("init json = %s", out)
	}

	raw, readErr := os.ReadFile(filepath.Join(dir, constants.DefaultProjectConfig))
	if readErr != nil {
		t.Fatalf("read envsyncrc.toml: %v", readErr)
	}
	text := string(raw)
	if !strings.Contains(text, `app_name = "billing-api"`) || !strings.Contains(text, `env_type_name = "Development"`) {
		t.Fatalf("envsyncrc.toml = %s", text)
	}
}
