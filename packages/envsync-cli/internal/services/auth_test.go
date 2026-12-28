package services

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	core "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk/core"

	sessionauth "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/auth"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/config"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository/responses"
)

type fakeAuthRepo struct {
	logout      func(ctx context.Context, accessToken, refreshToken string) error
	logoutCalls int
	lastAccess  string
	lastRefresh string
}

func (f *fakeAuthRepo) LoginDeviceCode(context.Context) (responses.DeviceCodeResponse, error) {
	return responses.DeviceCodeResponse{}, errors.New("unused")
}

func (f *fakeAuthRepo) LoginToken(context.Context, string, string, string) (responses.LoginTokenResponse, error) {
	return responses.LoginTokenResponse{}, errors.New("unused")
}

func (f *fakeAuthRepo) Whoami(context.Context) (responses.UserInfoResponse, error) {
	return responses.UserInfoResponse{}, errors.New("unused")
}

func (f *fakeAuthRepo) LogoutCliSession(ctx context.Context, accessToken, refreshToken string) error {
	f.logoutCalls++
	f.lastAccess = accessToken
	f.lastRefresh = refreshToken
	if f.logout != nil {
		return f.logout(ctx, accessToken, refreshToken)
	}
	return nil
}

var _ repository.AuthRepository = (*fakeAuthRepo)(nil)

func isolateCLIHome(t *testing.T) {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	t.Setenv("APPDATA", t.TempDir())
}

func writeAuthConfig(t *testing.T, auth config.AuthConfig) {
	t.Helper()
	cfg := config.DefaultConfig()
	cfg.AuthConfig = auth
	if err := cfg.WriteConfigFile(); err != nil {
		t.Fatalf("WriteConfigFile: %v", err)
	}
}

func readAuthConfig(t *testing.T) config.AuthConfig {
	t.Helper()
	cfg, err := config.ReadConfigFile()
	if err != nil {
		t.Fatalf("ReadConfigFile: %v", err)
	}
	return cfg.AuthConfig
}

func TestLogoutRevokesDirectorySessionWhenOAuthTokensPresent(t *testing.T) {
	isolateCLIHome(t)
	writeAuthConfig(t, config.AuthConfig{
		AccessToken:  "access-token",
		RefreshToken: "refresh-token",
		ClientID:     "cli-client",
	})
	key, err := sessionauth.GenerateKey()
	if err != nil {
		t.Fatal(err)
	}
	path, err := sessionauth.KeyPath()
	if err != nil {
		t.Fatal(err)
	}
	if err := key.Save(path); err != nil {
		t.Fatal(err)
	}

	repo := &fakeAuthRepo{}
	svc := &auth{repo: repo}
	if err := svc.Logout(context.Background()); err != nil {
		t.Fatalf("Logout: %v", err)
	}
	if repo.logoutCalls != 1 {
		t.Fatalf("server logout calls = %d, want 1", repo.logoutCalls)
	}
	if repo.lastAccess != "access-token" {
		t.Fatalf("access token = %q, want access-token", repo.lastAccess)
	}
	if repo.lastRefresh != "refresh-token" {
		t.Fatalf("refresh token = %q, want refresh-token", repo.lastRefresh)
	}
	got := readAuthConfig(t)
	if got != (config.AuthConfig{}) {
		t.Fatalf("local credentials not cleared: %+v", got)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("DPoP key still present: %v", err)
	}
}

func TestLogoutAPIKeyOnlyClearsLocalWhenServerReturns400(t *testing.T) {
	isolateCLIHome(t)
	t.Setenv("API_KEY", "es_test_api_key")
	writeAuthConfig(t, config.AuthConfig{})

	repo := &fakeAuthRepo{logout: func(context.Context, string, string) error {
		return core.NewAPIError(http.StatusBadRequest, errors.New("no directory session"))
	}}
	svc := &auth{repo: repo}
	if err := svc.Logout(context.Background()); err != nil {
		t.Fatalf("API-key-only logout should succeed, got %v", err)
	}
	if repo.logoutCalls != 0 {
		t.Fatalf("server logout calls = %d, want 0 for API-key-only session", repo.logoutCalls)
	}
	got := readAuthConfig(t)
	if got != (config.AuthConfig{}) {
		t.Fatalf("local credentials not cleared: %+v", got)
	}
}

func TestLogoutNotLoggedInSucceedsWhenServerReturns401(t *testing.T) {
	isolateCLIHome(t)
	t.Setenv("API_KEY", "")
	writeAuthConfig(t, config.AuthConfig{})

	repo := &fakeAuthRepo{logout: func(context.Context, string, string) error {
		return core.NewAPIError(http.StatusUnauthorized, errors.New("unauthorized"))
	}}
	svc := &auth{repo: repo}
	if err := svc.Logout(context.Background()); err != nil {
		t.Fatalf("logged-out logout should succeed, got %v", err)
	}
	if repo.logoutCalls != 0 {
		t.Fatalf("server logout calls = %d, want 0 when not logged in", repo.logoutCalls)
	}
}

func TestLogoutTreats400And401AsMissingDirectorySession(t *testing.T) {
	for _, tc := range []struct {
		name string
		err  error
	}{
		{"400", core.NewAPIError(http.StatusBadRequest, errors.New("bad request"))},
		{"401", core.NewAPIError(http.StatusUnauthorized, errors.New("unauthorized"))},
	} {
		t.Run(tc.name, func(t *testing.T) {
			isolateCLIHome(t)
			writeAuthConfig(t, config.AuthConfig{
				AccessToken:  "stale-access",
				RefreshToken: "stale-refresh",
			})
			repo := &fakeAuthRepo{logout: func(context.Context, string, string) error {
				return fmt.Errorf("failed to revoke directory session: %w", tc.err)
			}}
			svc := &auth{repo: repo}
			if err := svc.Logout(context.Background()); err != nil {
				t.Fatalf("Logout: %v", err)
			}
			if repo.logoutCalls != 1 {
				t.Fatalf("server logout calls = %d, want 1", repo.logoutCalls)
			}
			got := readAuthConfig(t)
			if got != (config.AuthConfig{}) {
				t.Fatalf("local credentials not cleared: %+v", got)
			}
		})
	}
}

func TestLogoutReportsDirectoryRevokeFailureAfterClearingLocal(t *testing.T) {
	isolateCLIHome(t)
	writeAuthConfig(t, config.AuthConfig{
		AccessToken:  "access-token",
		RefreshToken: "refresh-token",
	})
	repo := &fakeAuthRepo{logout: func(context.Context, string, string) error {
		return core.NewAPIError(http.StatusBadGateway, errors.New("DIRECTORY_REVOKE_FAILED"))
	}}
	svc := &auth{repo: repo}
	err := svc.Logout(context.Background())
	if err == nil {
		t.Fatal("want server logout failure")
	}
	got := readAuthConfig(t)
	if got != (config.AuthConfig{}) {
		t.Fatalf("local credentials not cleared after 502: %+v", got)
	}
}
