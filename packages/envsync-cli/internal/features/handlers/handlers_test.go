package handlers

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/urfave/cli/v3"

	sdk "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	appUseCase "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/app"
	authUseCase "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/auth"
	configUseCase "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/config"
	envUseCase "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/environment"
	exportUseCase "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/export"
	initUseCase "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/init"
	rotationUseCase "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/rotation"
	serviceTokenUseCase "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/service_token"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/tui/factory"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
)

// fakeClientSecret is the credential the fakes stand in for. The real client
// would hold it in memory to call the API; no handler output may ever contain
// it. runCLI enforces that on every command the suite runs, so the tests'
// output contains no secret value.
const fakeClientSecret = "s3ntinel-Secret-Value-9f3c2a"

// --- test plumbing ---

// flagSpec describes one command's flags. runCLI builds fresh flag objects on
// every run because urfave/cli flags carry parse state between runs.
type flagSpec struct {
	bools  []string
	strs   []string
	ints   []string
	slices []string
	durs   []string
}

func (s flagSpec) build() []cli.Flag {
	flags := make([]cli.Flag, 0, len(s.bools)+len(s.strs)+len(s.ints)+len(s.slices)+len(s.durs))
	for _, name := range s.bools {
		flags = append(flags, &cli.BoolFlag{Name: name})
	}
	for _, name := range s.strs {
		flags = append(flags, &cli.StringFlag{Name: name})
	}
	for _, name := range s.ints {
		flags = append(flags, &cli.IntFlag{Name: name})
	}
	for _, name := range s.slices {
		flags = append(flags, &cli.StringSliceFlag{Name: name})
	}
	for _, name := range s.durs {
		flags = append(flags, &cli.DurationFlag{Name: name})
	}
	return flags
}

var (
	configSpec      = flagSpec{bools: []string{"json"}}
	authSpec        = flagSpec{bools: []string{"json", "no-browser", "no-wait", "list"}, strs: []string{"org-id"}}
	appCreateSpec   = flagSpec{bools: []string{"json", "enable-secret", "default-types"}, strs: []string{"name", "description", "public-key"}, slices: []string{"metadata"}}
	appDeleteSpec   = flagSpec{bools: []string{"json"}, strs: []string{"id", "name"}}
	appListSpec     = flagSpec{bools: []string{"json"}}
	envSwitchSpec   = flagSpec{bools: []string{"json"}, strs: []string{"env-id"}}
	envListSpec     = flagSpec{bools: []string{"json"}, strs: []string{"app-id"}}
	envDeleteSpec   = flagSpec{bools: []string{"json"}, strs: []string{"id"}}
	tokenCreateSpec = flagSpec{bools: []string{"json", "read", "write"}, strs: []string{"name", "app-id", "env-type-id"}, ints: []string{"expires-in-days"}}
	tokenIDSpec     = flagSpec{bools: []string{"json"}, strs: []string{"id"}}
	tokenListSpec   = flagSpec{bools: []string{"json"}}
	initSpec        = flagSpec{bools: []string{"json"}, strs: []string{"app-id", "env-type-id", "config"}}
	genPemSpec      = flagSpec{strs: []string{"output"}}
	exportSpec      = flagSpec{strs: []string{"app", "env", "env-type", "app-id", "env-type-id", "config", "format", "enable-secrets", "is-secret-managed", "private-key-file", "output"}}
	rotListSpec     = flagSpec{bools: []string{"json"}}
	rotIDSpec       = flagSpec{bools: []string{"json"}, strs: []string{"id"}}
	teamListSpec    = flagSpec{bools: []string{"json"}}
	teamCreateSpec  = flagSpec{bools: []string{"json"}, strs: []string{"name", "description", "color"}}
	teamUpdateSpec  = flagSpec{strs: []string{"id", "name", "description", "color"}}
	teamDeleteSpec  = flagSpec{strs: []string{"id"}}
	teamMemberSpec  = flagSpec{strs: []string{"id", "user-id"}}
	teamRoleSpec    = flagSpec{strs: []string{"id", "role-id"}}
	crDirectSpec    = flagSpec{bools: []string{"json"}, strs: []string{"app-id", "target-env-type-id", "title", "message", "env-key", "env-operation", "env-value", "secret-key", "secret-operation", "secret-value", "from-file"}, slices: []string{"env", "secret"}}
	crPromoSpec     = flagSpec{bools: []string{"json"}, strs: []string{"app-id", "source-env-type-id", "target-env-type-id", "title", "message"}}
	crListSpec      = flagSpec{bools: []string{"json"}}
	crIDSpec        = flagSpec{bools: []string{"json"}, strs: []string{"id"}}
	crRejectSpec    = flagSpec{bools: []string{"json"}, strs: []string{"id", "reason"}}
)

// runCLI runs one handler method as an urfave/cli command with its flags and
// positional arguments, and returns what landed on stdout and stderr.
func runCLI(t *testing.T, spec flagSpec, action cli.ActionFunc, args ...string) (string, string, error) {
	t.Helper()
	stdout := &bytes.Buffer{}
	stderr := &bytes.Buffer{}
	cmd := &cli.Command{
		Name:      "envsync",
		Flags:     spec.build(),
		Action:    action,
		Writer:    stdout,
		ErrWriter: stderr,
	}
	err := cmd.Run(context.Background(), append([]string{"envsync"}, args...))
	out, errOut := stdout.String(), stderr.String()
	if strings.Contains(out, fakeClientSecret) || strings.Contains(errOut, fakeClientSecret) {
		t.Fatal("command output contains the client secret")
	}
	return out, errOut, err
}

// silenceTTY pins the process streams to /dev/null so handlers never detect a
// terminal and never open an interactive picker during tests.
func silenceTTY(t *testing.T) {
	t.Helper()
	devnull, err := os.Open(os.DevNull)
	if err != nil {
		t.Fatalf("open %s: %v", os.DevNull, err)
	}
	oldIn, oldErr := os.Stdin, os.Stderr
	os.Stdin, os.Stderr = devnull, devnull
	t.Cleanup(func() {
		os.Stdin, os.Stderr = oldIn, oldErr
		_ = devnull.Close()
	})
}

// --- fakes: each stands in for the client-backed use case ---

type fakeSetConfig struct {
	secret  string
	execute func(context.Context, configUseCase.SetConfigRequest) error
}

func (f *fakeSetConfig) Execute(ctx context.Context, req configUseCase.SetConfigRequest) error {
	if f.execute != nil {
		return f.execute(ctx, req)
	}
	return nil
}

type fakeGetConfig struct {
	secret  string
	execute func(context.Context, configUseCase.GetConfigRequest) (*configUseCase.GetConfigResponse, error)
}

func (f *fakeGetConfig) Execute(ctx context.Context, req configUseCase.GetConfigRequest) (*configUseCase.GetConfigResponse, error) {
	if f.execute != nil {
		return f.execute(ctx, req)
	}
	return &configUseCase.GetConfigResponse{Values: map[string]string{}}, nil
}

type fakeResetConfig struct {
	secret  string
	execute func(context.Context, configUseCase.ResetConfigRequest) error
}

func (f *fakeResetConfig) Execute(ctx context.Context, req configUseCase.ResetConfigRequest) error {
	if f.execute != nil {
		return f.execute(ctx, req)
	}
	return nil
}

type fakeLogin struct {
	secret             string
	execute            func(context.Context) (*authUseCase.LoginResponse, error)
	executeWithOptions func(context.Context, authUseCase.LoginOptions) (*authUseCase.LoginResponse, error)
}

func (f *fakeLogin) Execute(ctx context.Context) (*authUseCase.LoginResponse, error) {
	if f.execute != nil {
		return f.execute(ctx)
	}
	return &authUseCase.LoginResponse{Success: true}, nil
}

func (f *fakeLogin) ExecuteWithOptions(ctx context.Context, opts authUseCase.LoginOptions) (*authUseCase.LoginResponse, error) {
	if f.executeWithOptions != nil {
		return f.executeWithOptions(ctx, opts)
	}
	return &authUseCase.LoginResponse{Success: true}, nil
}

type fakeLogout struct {
	secret  string
	execute func(context.Context) error
}

func (f *fakeLogout) Execute(ctx context.Context) error {
	if f.execute != nil {
		return f.execute(ctx)
	}
	return nil
}

type fakeWhoami struct {
	secret  string
	execute func(context.Context) (*authUseCase.WhoamiResponse, error)
}

func (f *fakeWhoami) Execute(ctx context.Context) (*authUseCase.WhoamiResponse, error) {
	if f.execute != nil {
		return f.execute(ctx)
	}
	return &authUseCase.WhoamiResponse{IsLoggedIn: true}, nil
}

type fakeSwitchOrg struct {
	list     func(context.Context) (*authUseCase.SwitchOrgResponse, error)
	switchFn func(context.Context, string) (*authUseCase.SwitchOrgResponse, error)
}

func (f *fakeSwitchOrg) List(ctx context.Context) (*authUseCase.SwitchOrgResponse, error) {
	if f.list != nil {
		return f.list(ctx)
	}
	return &authUseCase.SwitchOrgResponse{}, nil
}

func (f *fakeSwitchOrg) Switch(ctx context.Context, orgID string) (*authUseCase.SwitchOrgResponse, error) {
	if f.switchFn != nil {
		return f.switchFn(ctx, orgID)
	}
	return &authUseCase.SwitchOrgResponse{SelectedOrgID: orgID}, nil
}

type fakeCreateApp struct {
	execute func(context.Context, domain.Application) (*domain.Application, error)
}

func (f *fakeCreateApp) Execute(ctx context.Context, app domain.Application) (*domain.Application, error) {
	if f.execute != nil {
		return f.execute(ctx, app)
	}
	return &app, nil
}

type fakeDeleteApp struct {
	execute func(context.Context) ([]domain.Application, error)
}

func (f *fakeDeleteApp) Execute(ctx context.Context) ([]domain.Application, error) {
	if f.execute != nil {
		return f.execute(ctx)
	}
	return nil, nil
}

type fakeListApps struct {
	execute func(context.Context) ([]domain.Application, error)
}

func (f *fakeListApps) Execute(ctx context.Context) ([]domain.Application, error) {
	if f.execute != nil {
		return f.execute(ctx)
	}
	return nil, nil
}

type fakeGetEnvs struct {
	byAppID func(context.Context, string) ([]domain.EnvType, error)
	byID    func(context.Context, string) (domain.EnvType, error)
}

func (f *fakeGetEnvs) ExecuteByAppID(ctx context.Context, appID string) ([]domain.EnvType, error) {
	if f.byAppID != nil {
		return f.byAppID(ctx, appID)
	}
	return nil, nil
}

func (f *fakeGetEnvs) ExecuteByID(ctx context.Context, id string) (domain.EnvType, error) {
	if f.byID != nil {
		return f.byID(ctx, id)
	}
	return domain.EnvType{}, nil
}

type fakeSwitchEnv struct {
	execute func(context.Context, domain.EnvType) (domain.EnvType, error)
}

func (f *fakeSwitchEnv) Execute(ctx context.Context, env domain.EnvType) (domain.EnvType, error) {
	if f.execute != nil {
		return f.execute(ctx, env)
	}
	return env, nil
}

type fakeDeleteEnv struct {
	execute func(context.Context, string) error
}

func (f *fakeDeleteEnv) Execute(ctx context.Context, id string) error {
	if f.execute != nil {
		return f.execute(ctx, id)
	}
	return nil
}

type fakeCreateToken struct {
	execute func(context.Context, *domain.ServiceToken) (*domain.ServiceToken, error)
}

func (f *fakeCreateToken) Execute(ctx context.Context, req *domain.ServiceToken) (*domain.ServiceToken, error) {
	if f.execute != nil {
		return f.execute(ctx, req)
	}
	// The create response deliberately carries no secret: the fake client
	// keeps fakeClientSecret to itself, so test output cannot leak it.
	return &domain.ServiceToken{ID: "tok-1", Name: req.Name}, nil
}

type fakeListTokens struct {
	execute func(context.Context) ([]domain.ServiceToken, error)
}

func (f *fakeListTokens) Execute(ctx context.Context) ([]domain.ServiceToken, error) {
	if f.execute != nil {
		return f.execute(ctx)
	}
	return nil, nil
}

type fakeGetToken struct {
	execute func(context.Context, string) (*domain.ServiceToken, error)
}

func (f *fakeGetToken) Execute(ctx context.Context, id string) (*domain.ServiceToken, error) {
	if f.execute != nil {
		return f.execute(ctx, id)
	}
	return &domain.ServiceToken{ID: id}, nil
}

type fakeDeleteToken struct {
	execute func(context.Context, string) error
}

func (f *fakeDeleteToken) Execute(ctx context.Context, id string) error {
	if f.execute != nil {
		return f.execute(ctx, id)
	}
	return nil
}

type fakeInit struct {
	execute            func(context.Context, string) (initUseCase.InitResult, error)
	executeWithOptions func(context.Context, string, string, string) (initUseCase.InitResult, error)
}

func (f *fakeInit) Execute(ctx context.Context, config string) (initUseCase.InitResult, error) {
	if f.execute != nil {
		return f.execute(ctx, config)
	}
	return initUseCase.InitResult{Path: "envsyncrc.toml"}, nil
}

func (f *fakeInit) ExecuteWithOptions(ctx context.Context, config, appID, envTypeID string) (initUseCase.InitResult, error) {
	if f.executeWithOptions != nil {
		return f.executeWithOptions(ctx, config, appID, envTypeID)
	}
	return initUseCase.InitResult{Path: "envsyncrc.toml"}, nil
}

type fakeGenKeyPair struct {
	generate func(context.Context, string) error
}

func (f *fakeGenKeyPair) GenerateKeyPair(ctx context.Context, output string) error {
	if f.generate != nil {
		return f.generate(ctx, output)
	}
	return nil
}

type fakeExport struct {
	execute func(context.Context, exportUseCase.ExportOptions) (exportUseCase.ExportResult, error)
}

func (f *fakeExport) Execute(ctx context.Context, opts exportUseCase.ExportOptions) (exportUseCase.ExportResult, error) {
	if f.execute != nil {
		return f.execute(ctx, opts)
	}
	return exportUseCase.ExportResult{}, nil
}

type fakeListPolicies struct {
	execute func(context.Context, *sdk.GetRotationPoliciesRequest) (sdk.RotationPoliciesResponse, error)
}

func (f *fakeListPolicies) Execute(ctx context.Context, req *sdk.GetRotationPoliciesRequest) (sdk.RotationPoliciesResponse, error) {
	if f.execute != nil {
		return f.execute(ctx, req)
	}
	return sdk.RotationPoliciesResponse{}, nil
}

type fakeGetPolicy struct {
	execute func(context.Context, string) (*sdk.RotationPolicyResponse, error)
}

func (f *fakeGetPolicy) Execute(ctx context.Context, id string) (*sdk.RotationPolicyResponse, error) {
	if f.execute != nil {
		return f.execute(ctx, id)
	}
	return &sdk.RotationPolicyResponse{}, nil
}

type fakeTriggerRotation struct {
	execute func(context.Context, string) (*sdk.TriggerRotationResponse, error)
}

func (f *fakeTriggerRotation) Execute(ctx context.Context, id string) (*sdk.TriggerRotationResponse, error) {
	if f.execute != nil {
		return f.execute(ctx, id)
	}
	return &sdk.TriggerRotationResponse{}, nil
}

type fakeRotationStates struct {
	execute func(context.Context, string) (sdk.RotationStatesResponse, error)
}

func (f *fakeRotationStates) Execute(ctx context.Context, id string) (sdk.RotationStatesResponse, error) {
	if f.execute != nil {
		return f.execute(ctx, id)
	}
	return sdk.RotationStatesResponse{}, nil
}

type fakeRevokeExpired struct {
	execute func(context.Context) (*sdk.RevokeOldCredentialResponse, error)
}

func (f *fakeRevokeExpired) Execute(ctx context.Context) (*sdk.RevokeOldCredentialResponse, error) {
	if f.execute != nil {
		return f.execute(ctx)
	}
	return &sdk.RevokeOldCredentialResponse{}, nil
}

type fakeTeamRepo struct {
	list         func(context.Context) ([]repository.TeamResponse, error)
	create       func(context.Context, map[string]any) (repository.TeamResponse, error)
	update       func(context.Context, string, map[string]any) error
	delete       func(context.Context, string) error
	addMember    func(context.Context, string, string) error
	removeMember func(context.Context, string, string) error
	assignRole   func(context.Context, string, string) error
	unassignRole func(context.Context, string) error
}

func (f *fakeTeamRepo) List(ctx context.Context) ([]repository.TeamResponse, error) {
	if f.list != nil {
		return f.list(ctx)
	}
	return nil, nil
}

func (f *fakeTeamRepo) Get(ctx context.Context, id string) (repository.TeamDetailResponse, error) {
	return repository.TeamDetailResponse{}, nil
}

func (f *fakeTeamRepo) Create(ctx context.Context, payload map[string]any) (repository.TeamResponse, error) {
	if f.create != nil {
		return f.create(ctx, payload)
	}
	return repository.TeamResponse{}, nil
}

func (f *fakeTeamRepo) Update(ctx context.Context, id string, payload map[string]any) error {
	if f.update != nil {
		return f.update(ctx, id, payload)
	}
	return nil
}

func (f *fakeTeamRepo) Delete(ctx context.Context, id string) error {
	if f.delete != nil {
		return f.delete(ctx, id)
	}
	return nil
}

func (f *fakeTeamRepo) AddMember(ctx context.Context, teamID, userID string) error {
	if f.addMember != nil {
		return f.addMember(ctx, teamID, userID)
	}
	return nil
}

func (f *fakeTeamRepo) RemoveMember(ctx context.Context, teamID, userID string) error {
	if f.removeMember != nil {
		return f.removeMember(ctx, teamID, userID)
	}
	return nil
}

func (f *fakeTeamRepo) AssignRole(ctx context.Context, teamID, roleID string) error {
	if f.assignRole != nil {
		return f.assignRole(ctx, teamID, roleID)
	}
	return nil
}

func (f *fakeTeamRepo) UnassignRole(ctx context.Context, teamID string) error {
	if f.unassignRole != nil {
		return f.unassignRole(ctx, teamID)
	}
	return nil
}

type fakeChangeRequestRepo struct {
	createDirect    func(context.Context, map[string]any) (repository.ChangeRequestResponse, error)
	createPromotion func(context.Context, map[string]any) (repository.ChangeRequestResponse, error)
	list            func(context.Context) ([]repository.ChangeRequestResponse, error)
	get             func(context.Context, string) (repository.ChangeRequestResponse, error)
	approve         func(context.Context, string) (repository.ChangeRequestResponse, error)
	reject          func(context.Context, string, string) (repository.ChangeRequestResponse, error)
	cancel          func(context.Context, string) (repository.ChangeRequestResponse, error)
}

func (f *fakeChangeRequestRepo) CreateDirect(ctx context.Context, payload map[string]any) (repository.ChangeRequestResponse, error) {
	if f.createDirect != nil {
		return f.createDirect(ctx, payload)
	}
	return repository.ChangeRequestResponse{}, nil
}

func (f *fakeChangeRequestRepo) CreatePromotion(ctx context.Context, payload map[string]any) (repository.ChangeRequestResponse, error) {
	if f.createPromotion != nil {
		return f.createPromotion(ctx, payload)
	}
	return repository.ChangeRequestResponse{}, nil
}

func (f *fakeChangeRequestRepo) List(ctx context.Context) ([]repository.ChangeRequestResponse, error) {
	if f.list != nil {
		return f.list(ctx)
	}
	return nil, nil
}

func (f *fakeChangeRequestRepo) Get(ctx context.Context, id string) (repository.ChangeRequestResponse, error) {
	if f.get != nil {
		return f.get(ctx, id)
	}
	return repository.ChangeRequestResponse{}, nil
}

func (f *fakeChangeRequestRepo) Approve(ctx context.Context, id string) (repository.ChangeRequestResponse, error) {
	if f.approve != nil {
		return f.approve(ctx, id)
	}
	return repository.ChangeRequestResponse{}, nil
}

func (f *fakeChangeRequestRepo) Reject(ctx context.Context, id, reason string) (repository.ChangeRequestResponse, error) {
	if f.reject != nil {
		return f.reject(ctx, id, reason)
	}
	return repository.ChangeRequestResponse{}, nil
}

func (f *fakeChangeRequestRepo) Cancel(ctx context.Context, id string) (repository.ChangeRequestResponse, error) {
	if f.cancel != nil {
		return f.cancel(ctx, id)
	}
	return repository.ChangeRequestResponse{}, nil
}

// --- config handler ---

func TestConfigHandlerSetGetReset(t *testing.T) {
	silenceTTY(t)

	t.Run("Set", func(t *testing.T) {
		var got map[string]string
		set := &fakeSetConfig{secret: fakeClientSecret, execute: func(_ context.Context, req configUseCase.SetConfigRequest) error {
			got = req.KeyValuePairs
			return nil
		}}
		h := NewConfigHandler(set, &fakeGetConfig{}, &fakeResetConfig{}, formatters.NewConfigFormatter())

		out, _, err := runCLI(t, configSpec, h.Set, "--json", "backend_url=https://api.example.com", "otel_config.disabled=true")
		if err != nil {
			t.Fatalf("Set returned error: %v", err)
		}
		if got["backend_url"] != "https://api.example.com" || got["otel_config.disabled"] != "true" {
			t.Fatalf("use case got %v", got)
		}
		if !strings.Contains(out, "Configuration updated successfully") {
			t.Fatalf("missing success message in %q", out)
		}

		out, _, err = runCLI(t, configSpec, h.Set, "backend_url=https://api.example.com")
		if err != nil || !strings.Contains(out, "Configuration updated successfully") {
			t.Fatalf("plain Set: err=%v out=%q", err, out)
		}
	})

	t.Run("SetInputErrors", func(t *testing.T) {
		h := NewConfigHandler(&fakeSetConfig{}, &fakeGetConfig{}, &fakeResetConfig{}, formatters.NewConfigFormatter())

		if _, _, err := runCLI(t, configSpec, h.Set); err == nil || !strings.Contains(err.Error(), "No arguments provided") {
			t.Fatalf("want no-args error, got %v", err)
		}
		if _, _, err := runCLI(t, configSpec, h.Set, "novalue"); err == nil || !strings.Contains(err.Error(), "Invalid format") {
			t.Fatalf("want invalid-format error, got %v", err)
		}
		if _, _, err := runCLI(t, configSpec, h.Set, "=novalue"); err == nil || !strings.Contains(err.Error(), "Empty key") {
			t.Fatalf("want empty-key error, got %v", err)
		}
	})

	t.Run("SetUseCaseErrors", func(t *testing.T) {
		for _, tc := range []struct {
			name string
			err  error
			want string
		}{
			{"validation", configUseCase.NewValidationError("bad key", "key", nil), "Validation error"},
			{"filesystem", configUseCase.NewFileSystemError("cannot write", nil), "File system error"},
			{"permission", configUseCase.NewPermissionError("denied", nil), "Permission error"},
			{"notfound", configUseCase.NewNotFoundError("missing", nil), "Configuration not found"},
			{"corrupted", configUseCase.NewCorruptedError("broken", nil), "Configuration corrupted"},
			{"service", configUseCase.NewServiceError("down", nil), "Service error"},
			{"plain", errors.New("boom"), "Unexpected error"},
		} {
			t.Run(tc.name, func(t *testing.T) {
				set := &fakeSetConfig{execute: func(context.Context, configUseCase.SetConfigRequest) error { return tc.err }}
				h := NewConfigHandler(set, &fakeGetConfig{}, &fakeResetConfig{}, formatters.NewConfigFormatter())

				_, errOut, err := runCLI(t, configSpec, h.Set, "backend_url=https://api.example.com")
				if err == nil || !strings.Contains(errOut, tc.want) {
					t.Fatalf("want %q in stderr, got err=%v stderr=%q", tc.want, err, errOut)
				}
			})
		}

		set := &fakeSetConfig{execute: func(context.Context, configUseCase.SetConfigRequest) error { return errors.New("boom") }}
		h := NewConfigHandler(set, &fakeGetConfig{}, &fakeResetConfig{}, formatters.NewConfigFormatter())
		out, _, err := runCLI(t, configSpec, h.Set, "--json", "backend_url=https://api.example.com")
		if err == nil || !strings.Contains(out, `"error"`) {
			t.Fatalf("want JSON error, got err=%v out=%q", err, out)
		}
	})

	t.Run("Get", func(t *testing.T) {
		get := &fakeGetConfig{secret: fakeClientSecret, execute: func(_ context.Context, req configUseCase.GetConfigRequest) (*configUseCase.GetConfigResponse, error) {
			return &configUseCase.GetConfigResponse{
				Values: map[string]string{"backend_url": "https://api.example.com", "otel_config.endpoint": "https://otel.example.com"},
			}, nil
		}}
		h := NewConfigHandler(&fakeSetConfig{}, get, &fakeResetConfig{}, formatters.NewConfigFormatter())

		out, _, err := runCLI(t, configSpec, h.Get)
		if err != nil || !strings.Contains(out, "Config") {
			t.Fatalf("get-all: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, configSpec, h.Get, "--json")
		if err != nil || !strings.Contains(out, "backend_url") {
			t.Fatalf("get-all json: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, configSpec, h.Get, "backend_url")
		if err != nil || !strings.Contains(out, "backend_url") {
			t.Fatalf("get-one: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, configSpec, h.Get, "--json", "backend_url", "otel_config.endpoint")
		if err != nil || !strings.Contains(out, "otel_config.endpoint") {
			t.Fatalf("get-many json: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, configSpec, h.Get, "backend_url", "otel_config.endpoint")
		if err != nil || !strings.Contains(out, "otel_config.endpoint") {
			t.Fatalf("get-many: err=%v out=%q", err, out)
		}

		getErr := &fakeGetConfig{execute: func(context.Context, configUseCase.GetConfigRequest) (*configUseCase.GetConfigResponse, error) {
			return nil, configUseCase.NewNotFoundError("missing", nil)
		}}
		hErr := NewConfigHandler(&fakeSetConfig{}, getErr, &fakeResetConfig{}, formatters.NewConfigFormatter())
		if _, _, err := runCLI(t, configSpec, hErr.Get, "backend_url"); err == nil {
			t.Fatal("want get error")
		}
	})

	t.Run("Reset", func(t *testing.T) {
		var got configUseCase.ResetConfigRequest
		reset := &fakeResetConfig{execute: func(_ context.Context, req configUseCase.ResetConfigRequest) error {
			got = req
			return nil
		}}
		h := NewConfigHandler(&fakeSetConfig{}, &fakeGetConfig{}, reset, formatters.NewConfigFormatter())

		out, _, err := runCLI(t, configSpec, h.Reset)
		if err != nil || !strings.Contains(out, "All configuration values reset successfully") {
			t.Fatalf("reset-all: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, configSpec, h.Reset, "--json")
		if err != nil || !strings.Contains(out, "All configuration values reset successfully") {
			t.Fatalf("reset-all json: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, configSpec, h.Reset, "backend_url")
		if err != nil || !strings.Contains(out, "Configuration values reset successfully") {
			t.Fatalf("reset-one: err=%v out=%q", err, out)
		}
		if len(got.Keys) != 1 || got.Keys[0] != "backend_url" {
			t.Fatalf("reset keys = %v", got.Keys)
		}

		out, _, err = runCLI(t, configSpec, h.Reset, "--json", "backend_url")
		if err != nil || !strings.Contains(out, "Configuration values reset successfully") {
			t.Fatalf("reset-one json: err=%v out=%q", err, out)
		}

		resetErr := &fakeResetConfig{execute: func(context.Context, configUseCase.ResetConfigRequest) error {
			return configUseCase.NewServiceError("down", nil)
		}}
		hErr := NewConfigHandler(&fakeSetConfig{}, &fakeGetConfig{}, resetErr, formatters.NewConfigFormatter())
		if _, _, err := runCLI(t, configSpec, hErr.Reset); err == nil {
			t.Fatal("want reset error")
		}
	})
}

// --- auth handler ---

func TestAuthHandlerLoginLogoutWhoami(t *testing.T) {
	silenceTTY(t)

	t.Run("Login", func(t *testing.T) {
		var got authUseCase.LoginOptions
		login := &fakeLogin{secret: fakeClientSecret, executeWithOptions: func(_ context.Context, opts authUseCase.LoginOptions) (*authUseCase.LoginResponse, error) {
			got = opts
			return &authUseCase.LoginResponse{
				Success:  true,
				Message:  "Welcome back",
				UserInfo: &domain.UserInfo{UserId: "user-1", Email: "dev@example.com", Org: "acme", Role: "admin"},
			}, nil
		}}
		h := NewAuthHandler(login, &fakeLogout{}, &fakeWhoami{}, &fakeSwitchOrg{}, formatters.NewAuthFormatter())

		out, _, err := runCLI(t, authSpec, h.Login, "--no-browser", "--no-wait")
		if err != nil || !strings.Contains(out, "Welcome back") {
			t.Fatalf("login: err=%v out=%q", err, out)
		}
		if !got.NoBrowser || !got.NoWait || got.JSON {
			t.Fatalf("login options = %+v", got)
		}

		out, _, err = runCLI(t, authSpec, h.Login, "--json")
		if err != nil || !strings.Contains(out, `"success"`) {
			t.Fatalf("login json: err=%v out=%q", err, out)
		}

		loginNoInfo := &fakeLogin{executeWithOptions: func(context.Context, authUseCase.LoginOptions) (*authUseCase.LoginResponse, error) {
			return &authUseCase.LoginResponse{Success: true, Message: "device flow"}, nil
		}}
		h2 := NewAuthHandler(loginNoInfo, &fakeLogout{}, &fakeWhoami{}, &fakeSwitchOrg{}, formatters.NewAuthFormatter())
		out, _, err = runCLI(t, authSpec, h2.Login)
		if err != nil || !strings.Contains(out, "device flow") {
			t.Fatalf("login without user info: err=%v out=%q", err, out)
		}

		loginFail := &fakeLogin{executeWithOptions: func(context.Context, authUseCase.LoginOptions) (*authUseCase.LoginResponse, error) {
			return &authUseCase.LoginResponse{Success: false, Message: "denied"}, nil
		}}
		h3 := NewAuthHandler(loginFail, &fakeLogout{}, &fakeWhoami{}, &fakeSwitchOrg{}, formatters.NewAuthFormatter())
		if _, _, err := runCLI(t, authSpec, h3.Login); err != nil {
			t.Fatalf("login failure response should not error: %v", err)
		}
	})

	t.Run("LoginErrors", func(t *testing.T) {
		for _, tc := range []struct {
			name    string
			err     error
			want    string
			to      string
			wantErr bool
		}{
			{"notLoggedIn", authUseCase.NewNotLoggedInError("no session", nil), "Not logged in", "out", false},
			{"loginFailed", authUseCase.NewLoginFailedError("bad creds", nil), "Login failed", "err", true},
			{"tokenInvalid", authUseCase.NewTokenInvalidError("invalid", nil), "Token invalid", "err", true},
			{"tokenExpired", authUseCase.NewTokenExpiredError("expired", nil), "Token expired", "err", true},
			{"timeout", authUseCase.NewTimeoutError("slow", nil), "Authentication timeout", "err", true},
			{"cancelled", authUseCase.NewCancelledError("aborted", nil), "Authentication cancelled", "out", false},
			{"network", authUseCase.NewNetworkError("offline", nil), "Network error", "err", true},
			{"service", authUseCase.NewServiceError("down", nil), "Authentication error", "err", true},
			{"plain", errors.New("boom"), "Unexpected error", "err", true},
		} {
			t.Run(tc.name, func(t *testing.T) {
				login := &fakeLogin{executeWithOptions: func(context.Context, authUseCase.LoginOptions) (*authUseCase.LoginResponse, error) {
					return nil, tc.err
				}}
				h := NewAuthHandler(login, &fakeLogout{}, &fakeWhoami{}, &fakeSwitchOrg{}, formatters.NewAuthFormatter())
				out, errOut, err := runCLI(t, authSpec, h.Login)
				if tc.wantErr && err == nil {
					t.Fatal("want login error")
				}
				if !tc.wantErr && err != nil {
					t.Fatalf("want warning only, got %v", err)
				}
				if tc.to == "out" && !strings.Contains(out, tc.want) {
					t.Fatalf("want %q on stdout, got %q", tc.want, out)
				}
				if tc.to == "err" && !strings.Contains(errOut, tc.want) {
					t.Fatalf("want %q on stderr, got %q", tc.want, errOut)
				}
			})
		}
	})

	t.Run("Logout", func(t *testing.T) {
		h := NewAuthHandler(&fakeLogin{}, &fakeLogout{}, &fakeWhoami{}, &fakeSwitchOrg{}, formatters.NewAuthFormatter())
		out, _, err := runCLI(t, authSpec, h.Logout)
		if err != nil || !strings.Contains(out, "Logout successful") {
			t.Fatalf("logout: err=%v out=%q", err, out)
		}

		logoutErr := &fakeLogout{execute: func(context.Context) error { return authUseCase.NewNetworkError("offline", nil) }}
		hErr := NewAuthHandler(&fakeLogin{}, logoutErr, &fakeWhoami{}, &fakeSwitchOrg{}, formatters.NewAuthFormatter())
		_, errOut, err := runCLI(t, authSpec, hErr.Logout)
		if err == nil || !strings.Contains(errOut, "Network error") {
			t.Fatalf("logout error: err=%v stderr=%q", err, errOut)
		}
	})

	t.Run("Whoami", func(t *testing.T) {
		who := &fakeWhoami{secret: fakeClientSecret, execute: func(context.Context) (*authUseCase.WhoamiResponse, error) {
			return &authUseCase.WhoamiResponse{
				IsLoggedIn: true,
				UserInfo:   &domain.UserInfo{UserId: "user-1", Email: "dev@example.com", Org: "acme", Role: "admin"},
			}, nil
		}}
		h := NewAuthHandler(&fakeLogin{}, &fakeLogout{}, who, &fakeSwitchOrg{}, formatters.NewAuthFormatter())

		out, _, err := runCLI(t, authSpec, h.Whoami)
		if err != nil || !strings.Contains(out, "You are logged in") {
			t.Fatalf("whoami: err=%v out=%q", err, out)
		}

		anon := &fakeWhoami{execute: func(context.Context) (*authUseCase.WhoamiResponse, error) {
			return &authUseCase.WhoamiResponse{IsLoggedIn: false}, nil
		}}
		hAnon := NewAuthHandler(&fakeLogin{}, &fakeLogout{}, anon, &fakeSwitchOrg{}, formatters.NewAuthFormatter())
		out, _, err = runCLI(t, authSpec, hAnon.Whoami)
		if err != nil || !strings.Contains(out, "not logged in") {
			t.Fatalf("whoami anonymous: err=%v out=%q", err, out)
		}

		bare := &fakeWhoami{execute: func(context.Context) (*authUseCase.WhoamiResponse, error) {
			return &authUseCase.WhoamiResponse{IsLoggedIn: true}, nil
		}}
		hBare := NewAuthHandler(&fakeLogin{}, &fakeLogout{}, bare, &fakeSwitchOrg{}, formatters.NewAuthFormatter())
		if _, _, err := runCLI(t, authSpec, hBare.Whoami); err != nil {
			t.Fatalf("whoami without user info: %v", err)
		}

		whoErr := &fakeWhoami{execute: func(context.Context) (*authUseCase.WhoamiResponse, error) {
			return nil, authUseCase.NewTokenExpiredError("expired", nil)
		}}
		hErr := NewAuthHandler(&fakeLogin{}, &fakeLogout{}, whoErr, &fakeSwitchOrg{}, formatters.NewAuthFormatter())
		_, errOut, err := runCLI(t, authSpec, hErr.Whoami, "--json")
		if err == nil || !strings.Contains(errOut, "Token expired") {
			t.Fatalf("whoami error: err=%v stderr=%q", err, errOut)
		}
	})

	t.Run("Switch", func(t *testing.T) {
		var selected string
		sw := &fakeSwitchOrg{
			list: func(context.Context) (*authUseCase.SwitchOrgResponse, error) {
				return &authUseCase.SwitchOrgResponse{
					SelectedOrgID: "org-a",
					Memberships: []domain.OrgMembership{
						{OrgID: "org-a", OrgName: "Acme", RoleName: "admin", IsCurrent: true},
						{OrgID: "org-b", OrgName: "Beta", RoleName: "viewer"},
					},
				}, nil
			},
			switchFn: func(_ context.Context, orgID string) (*authUseCase.SwitchOrgResponse, error) {
				selected = orgID
				return &authUseCase.SwitchOrgResponse{
					SelectedOrgID: orgID,
					Memberships: []domain.OrgMembership{
						{OrgID: "org-b", OrgName: "Beta", RoleName: "viewer"},
					},
				}, nil
			},
		}
		h := NewAuthHandler(&fakeLogin{}, &fakeLogout{}, &fakeWhoami{}, sw, formatters.NewAuthFormatter())
		out, _, err := runCLI(t, authSpec, h.Switch, "--list")
		if err != nil || !strings.Contains(out, "org-a") || !strings.Contains(out, "org-b") {
			t.Fatalf("switch list: err=%v out=%q", err, out)
		}
		out, _, err = runCLI(t, authSpec, h.Switch, "--org-id", "org-b")
		if err != nil || selected != "org-b" || !strings.Contains(out, "org-b") {
			t.Fatalf("switch select: err=%v selected=%q out=%q", err, selected, out)
		}
	})
}

// --- app handler ---

func TestAppHandlerCreateListDelete(t *testing.T) {
	silenceTTY(t)

	t.Run("Create", func(t *testing.T) {
		var got domain.Application
		create := &fakeCreateApp{execute: func(_ context.Context, app domain.Application) (*domain.Application, error) {
			got = app
			app.ID = "app-1"
			return &app, nil
		}}
		h := NewAppHandler(create, &fakeDeleteApp{}, &fakeListApps{}, formatters.NewAppFormatter(), factory.NewAppFactory())

		out, _, err := runCLI(t, appCreateSpec, h.Create,
			"--name", "payments", "--description", "payments service",
			"--metadata", "team=platform", "--metadata", "tier=gold",
			"--enable-secret", "--public-key", "pub.pem", "--default-types")
		if err != nil {
			t.Fatalf("create returned error: %v", err)
		}
		if got.Name != "payments" || got.Description != "payments service" {
			t.Fatalf("application = %+v", got)
		}
		if got.Metadata["team"] != "platform" || got.Metadata["tier"] != "gold" {
			t.Fatalf("metadata = %v", got.Metadata)
		}
		if !got.EnableSecrets || got.PublicKey != "pub.pem" || got.IsManagedSecret {
			t.Fatalf("secrets fields = %+v", got)
		}
		if len(got.EnvTypes) != len(domain.DefaultEnvTypes) {
			t.Fatalf("env types = %v", got.EnvTypes)
		}
		if !strings.Contains(out, "payments") {
			t.Fatalf("missing create output in %q", out)
		}

		out, _, err = runCLI(t, appCreateSpec, h.Create, "--json", "--name", "payments")
		if err != nil || !strings.Contains(out, `"payments"`) {
			t.Fatalf("create json: err=%v out=%q", err, out)
		}
		if got.Description != "payments" {
			t.Fatalf("json without --description should default description to name, got %+v", got)
		}

		_, _, err = runCLI(t, appCreateSpec, h.Create, "--json")
		if err == nil || !strings.Contains(err.Error(), "name is required") {
			t.Fatalf("json without name: %v", err)
		}

		_, _, err = runCLI(t, appCreateSpec, h.Create)
		if err == nil || !strings.Contains(err.Error(), "name is required") {
			t.Fatalf("non-interactive without name: %v", err)
		}
	})

	t.Run("CreateWarnings", func(t *testing.T) {
		h := NewAppHandler(&fakeCreateApp{}, &fakeDeleteApp{}, &fakeListApps{}, formatters.NewAppFormatter(), factory.NewAppFactory())

		out, _, err := runCLI(t, appCreateSpec, h.Create, "--name", "payments", "--public-key", "pub.pem")
		if err != nil || !strings.Contains(out, "public-key was ignored") {
			t.Fatalf("public-key warning: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, appCreateSpec, h.Create, "--name", "payments", "--enable-secret")
		if err != nil || !strings.Contains(out, "self managed key") {
			t.Fatalf("managed-secret warning: err=%v out=%q", err, out)
		}

		_, errOut, err := runCLI(t, appCreateSpec, h.Create, "--json", "--name", "payments", "--enable-secret")
		if err != nil || !strings.Contains(errOut, "self managed key") {
			t.Fatalf("json warning goes to stderr: err=%v stderr=%q", err, errOut)
		}

		_, _, err = runCLI(t, appCreateSpec, h.Create, "--name", "payments", "--metadata", "not-a-pair")
		if err == nil || !strings.Contains(err.Error(), "Invalid metadata") {
			t.Fatalf("want metadata error, got %v", err)
		}
	})

	t.Run("CreateUseCaseErrors", func(t *testing.T) {
		for _, tc := range []struct {
			name    string
			err     error
			want    string
			to      string
			wantErr bool
		}{
			{"notFound", appUseCase.NewNotFoundError("no app", nil), "Application not found", "err", true},
			{"alreadyExists", appUseCase.NewAlreadyExistsError("dupe", nil), "Application already exists", "err", true},
			{"validation", appUseCase.NewValidationError("bad", nil), "Validation error", "err", true},
			{"accessDenied", appUseCase.NewAccessDeniedError("no", nil), "Access denied", "err", true},
			{"inUse", appUseCase.NewInUseError("busy", nil), "Cannot complete operation", "out", false},
			{"cancelled", appUseCase.NewCancelledError("stop", nil), "Operation cancelled", "out", false},
			{"tui", appUseCase.NewTUIError("render", nil), "TUI error", "err", true},
			{"service", appUseCase.NewServiceError("down", nil), "Service error", "err", true},
			{"plain", errors.New("boom"), "Unexpected error", "err", true},
		} {
			t.Run(tc.name, func(t *testing.T) {
				create := &fakeCreateApp{execute: func(context.Context, domain.Application) (*domain.Application, error) {
					return nil, tc.err
				}}
				h := NewAppHandler(create, &fakeDeleteApp{}, &fakeListApps{}, formatters.NewAppFormatter(), factory.NewAppFactory())
				out, errOut, err := runCLI(t, appCreateSpec, h.Create, "--name", "payments")
				if tc.wantErr && err == nil {
					t.Fatal("want create error")
				}
				if !tc.wantErr && err != nil {
					t.Fatalf("want warning only, got %v", err)
				}
				if tc.to == "out" && !strings.Contains(out, tc.want) {
					t.Fatalf("want %q on stdout, got %q", tc.want, out)
				}
				if tc.to == "err" && !strings.Contains(errOut, tc.want) {
					t.Fatalf("want %q on stderr, got %q", tc.want, errOut)
				}
			})
		}

		create := &fakeCreateApp{execute: func(context.Context, domain.Application) (*domain.Application, error) {
			return nil, errors.New("boom")
		}}
		h := NewAppHandler(create, &fakeDeleteApp{}, &fakeListApps{}, formatters.NewAppFormatter(), factory.NewAppFactory())
		out, _, err := runCLI(t, appCreateSpec, h.Create, "--json", "--name", "payments")
		if err == nil || !strings.Contains(out, `"error"`) {
			t.Fatalf("want JSON error, got err=%v out=%q", err, out)
		}
	})

	t.Run("List", func(t *testing.T) {
		list := &fakeListApps{execute: func(context.Context) ([]domain.Application, error) {
			return []domain.Application{{ID: "app-1", Name: "payments"}, {ID: "app-2", Name: "billing"}}, nil
		}}
		h := NewAppHandler(&fakeCreateApp{}, &fakeDeleteApp{}, list, formatters.NewAppFormatter(), factory.NewAppFactory())

		out, _, err := runCLI(t, appListSpec, h.List)
		if err != nil || !strings.Contains(out, "payments") {
			t.Fatalf("list: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, appListSpec, h.List, "--json")
		if err != nil || !strings.Contains(out, "billing") {
			t.Fatalf("list json: err=%v out=%q", err, out)
		}

		empty := &fakeListApps{execute: func(context.Context) ([]domain.Application, error) { return nil, nil }}
		hEmpty := NewAppHandler(&fakeCreateApp{}, &fakeDeleteApp{}, empty, formatters.NewAppFormatter(), factory.NewAppFactory())
		if _, _, err := runCLI(t, appListSpec, hEmpty.List); err != nil {
			t.Fatalf("list empty: %v", err)
		}

		listErr := &fakeListApps{execute: func(context.Context) ([]domain.Application, error) {
			return nil, appUseCase.NewServiceError("down", nil)
		}}
		hErr := NewAppHandler(&fakeCreateApp{}, &fakeDeleteApp{}, listErr, formatters.NewAppFormatter(), factory.NewAppFactory())
		_, errOut, err := runCLI(t, appListSpec, hErr.List)
		if err == nil || !strings.Contains(errOut, "Service error") {
			t.Fatalf("list error: err=%v stderr=%q", err, errOut)
		}
	})

	t.Run("Delete", func(t *testing.T) {
		var gotAppID, gotAppName any
		deleteApp := &fakeDeleteApp{execute: func(ctx context.Context) ([]domain.Application, error) {
			gotAppID, gotAppName = ctx.Value("appID"), ctx.Value("appName")
			return []domain.Application{{ID: "app-1", Name: "payments"}}, nil
		}}
		h := NewAppHandler(&fakeCreateApp{}, deleteApp, &fakeListApps{}, formatters.NewAppFormatter(), factory.NewAppFactory())

		out, _, err := runCLI(t, appDeleteSpec, h.Delete, "--id", "app-1", "--name", "payments")
		if err != nil || !strings.Contains(out, "Successfully deleted applications") {
			t.Fatalf("delete: err=%v out=%q", err, out)
		}
		if gotAppID != "app-1" || gotAppName != "payments" {
			t.Fatalf("context values = %v/%v", gotAppID, gotAppName)
		}

		out, _, err = runCLI(t, appDeleteSpec, h.Delete, "--json", "--id", "app-1")
		if err != nil || !strings.Contains(out, "deleted_apps") {
			t.Fatalf("delete json: err=%v out=%q", err, out)
		}
		if gotAppID != "app-1" || gotAppName != "" {
			t.Fatalf("context values = %v/%v", gotAppID, gotAppName)
		}

		out, _, err = runCLI(t, appDeleteSpec, h.Delete, "--json")
		if err == nil || !strings.Contains(out, "Application ID or Name is required") {
			t.Fatalf("delete without id: err=%v out=%q", err, out)
		}

		none := &fakeDeleteApp{execute: func(context.Context) ([]domain.Application, error) { return nil, nil }}
		hNone := NewAppHandler(&fakeCreateApp{}, none, &fakeListApps{}, formatters.NewAppFormatter(), factory.NewAppFactory())
		out, _, err = runCLI(t, appDeleteSpec, hNone.Delete, "--id", "app-1")
		if err != nil || !strings.Contains(out, "No application was selected") {
			t.Fatalf("delete none: err=%v out=%q", err, out)
		}

		deleteErr := &fakeDeleteApp{execute: func(context.Context) ([]domain.Application, error) {
			return nil, appUseCase.NewInUseError("busy", nil)
		}}
		hErr := NewAppHandler(&fakeCreateApp{}, deleteErr, &fakeListApps{}, formatters.NewAppFormatter(), factory.NewAppFactory())
		out, _, err = runCLI(t, appDeleteSpec, hErr.Delete, "--json", "--id", "app-1")
		if err == nil || !strings.Contains(out, `"error"`) {
			t.Fatalf("delete error json: err=%v out=%q", err, out)
		}
	})
}

// --- environment handler ---

func TestEnvironmentHandlerSwitchListDelete(t *testing.T) {
	silenceTTY(t)

	t.Run("Switch", func(t *testing.T) {
		var got domain.EnvType
		switchEnv := &fakeSwitchEnv{execute: func(_ context.Context, env domain.EnvType) (domain.EnvType, error) {
			got = env
			return domain.EnvType{ID: "env-1", Name: "Staging"}, nil
		}}
		h := NewEnvironmentHandler(&fakeGetEnvs{}, switchEnv, &fakeDeleteEnv{}, formatters.NewEnvFormatter(), factory.NewEnvFactory())

		out, _, err := runCLI(t, envSwitchSpec, h.SwitchEnvironment, "--env-id", "env-1")
		if err != nil || !strings.Contains(out, "Switched to Staging") {
			t.Fatalf("switch: err=%v out=%q", err, out)
		}
		if got.ID != "env-1" {
			t.Fatalf("env id = %q", got.ID)
		}

		out, _, err = runCLI(t, envSwitchSpec, h.SwitchEnvironment, "--json", "--env-id", "env-1")
		if err != nil || !strings.Contains(out, "Staging") {
			t.Fatalf("switch json: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, envSwitchSpec, h.SwitchEnvironment, "--json")
		if err == nil || !strings.Contains(out, "env-id must be provided") {
			t.Fatalf("switch json without id: err=%v out=%q", err, out)
		}
	})

	t.Run("SwitchErrors", func(t *testing.T) {
		for _, tc := range []struct {
			name    string
			err     error
			want    string
			wantErr bool
		}{
			{"validation", envUseCase.NewValidationError("bad", "id", nil), "Validation error", true},
			{"service", envUseCase.NewServiceError("down", nil), "Service error", true},
			{"notFound", envUseCase.NewNotFoundError("missing", nil), "Environment not found", true},
			{"corrupted", envUseCase.NewCorruptedError("broken", nil), "corrupted", true},
			{"permission", envUseCase.NewPermissionError("denied", nil), "Permission error", true},
			{"filesystem", envUseCase.NewFileSystemError("io", nil), "File system error", true},
			{"tui", envUseCase.NewTUIError("render", nil), "TUI error", true},
			{"cancelled", envUseCase.NewCancelledError("stop", nil), "stop", false},
			{"plain", errors.New("boom"), "Unexpected error", true},
		} {
			t.Run(tc.name, func(t *testing.T) {
				switchEnv := &fakeSwitchEnv{execute: func(context.Context, domain.EnvType) (domain.EnvType, error) {
					return domain.EnvType{}, tc.err
				}}
				h := NewEnvironmentHandler(&fakeGetEnvs{}, switchEnv, &fakeDeleteEnv{}, formatters.NewEnvFormatter(), factory.NewEnvFactory())
				_, errOut, err := runCLI(t, envSwitchSpec, h.SwitchEnvironment, "--env-id", "env-1")
				if tc.wantErr && err == nil {
					t.Fatal("want switch error")
				}
				if !tc.wantErr && err != nil {
					t.Fatalf("want warning only, got %v", err)
				}
				if !strings.Contains(errOut, tc.want) {
					t.Fatalf("want %q on stderr, got %q", tc.want, errOut)
				}
			})
		}
	})

	t.Run("List", func(t *testing.T) {
		getEnvs := &fakeGetEnvs{byAppID: func(_ context.Context, appID string) ([]domain.EnvType, error) {
			if appID != "app-1" {
				t.Errorf("app id = %q", appID)
			}
			return []domain.EnvType{{ID: "env-1", Name: "Staging"}, {ID: "env-2", Name: "Prod"}}, nil
		}}
		h := NewEnvironmentHandler(getEnvs, &fakeSwitchEnv{}, &fakeDeleteEnv{}, formatters.NewEnvFormatter(), factory.NewEnvFactory())

		out, _, err := runCLI(t, envListSpec, h.GetAllEnvironments, "--app-id", "app-1")
		if err != nil || !strings.Contains(out, "Staging") {
			t.Fatalf("list: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, envListSpec, h.GetAllEnvironments, "--json", "--app-id", "app-1")
		if err != nil || !strings.Contains(out, "Prod") {
			t.Fatalf("list json: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, envListSpec, h.GetAllEnvironments, "--json")
		if err == nil || !strings.Contains(out, "app-id must be provided") {
			t.Fatalf("list json without app-id: err=%v out=%q", err, out)
		}

		getErr := &fakeGetEnvs{byAppID: func(context.Context, string) ([]domain.EnvType, error) {
			return nil, envUseCase.NewNotFoundError("missing", nil)
		}}
		hErr := NewEnvironmentHandler(getErr, &fakeSwitchEnv{}, &fakeDeleteEnv{}, formatters.NewEnvFormatter(), factory.NewEnvFactory())
		_, errOut, err := runCLI(t, envListSpec, hErr.GetAllEnvironments, "--app-id", "app-1")
		if err == nil || !strings.Contains(errOut, "Environment not found") {
			t.Fatalf("list error: err=%v stderr=%q", err, errOut)
		}

		empty := &fakeGetEnvs{}
		hEmpty := NewEnvironmentHandler(empty, &fakeSwitchEnv{}, &fakeDeleteEnv{}, formatters.NewEnvFormatter(), factory.NewEnvFactory())
		if _, _, err := runCLI(t, envListSpec, hEmpty.GetAllEnvironments, "--app-id", "app-1"); err != nil {
			t.Fatalf("list empty: %v", err)
		}
	})

	t.Run("Delete", func(t *testing.T) {
		var gotID string
		deleteEnv := &fakeDeleteEnv{execute: func(_ context.Context, id string) error {
			gotID = id
			return nil
		}}
		h := NewEnvironmentHandler(&fakeGetEnvs{}, &fakeSwitchEnv{}, deleteEnv, formatters.NewEnvFormatter(), factory.NewEnvFactory())

		out, _, err := runCLI(t, envDeleteSpec, h.DeleteEnvironment, "--id", "env-1")
		if err != nil || !strings.Contains(out, "Environment deleted successfully(id: env-1)") {
			t.Fatalf("delete: err=%v out=%q", err, out)
		}
		if gotID != "env-1" {
			t.Fatalf("env id = %q", gotID)
		}

		out, _, err = runCLI(t, envDeleteSpec, h.DeleteEnvironment, "--json", "--id", "env-1")
		if err != nil || !strings.Contains(out, "Environment deleted successfully") {
			t.Fatalf("delete json: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, envDeleteSpec, h.DeleteEnvironment, "--json")
		if err == nil || !strings.Contains(out, "id must be provided") {
			t.Fatalf("delete json without id: err=%v out=%q", err, out)
		}

		_, _, err = runCLI(t, envDeleteSpec, h.DeleteEnvironment)
		if err == nil || !strings.Contains(err.Error(), "id is required for deletion") {
			t.Fatalf("delete without id: %v", err)
		}

		deleteErr := &fakeDeleteEnv{execute: func(context.Context, string) error {
			return envUseCase.NewPermissionError("denied", nil)
		}}
		hErr := NewEnvironmentHandler(&fakeGetEnvs{}, &fakeSwitchEnv{}, deleteErr, formatters.NewEnvFormatter(), factory.NewEnvFactory())
		_, errOut, err := runCLI(t, envDeleteSpec, hErr.DeleteEnvironment, "--id", "env-1")
		if err == nil || !strings.Contains(errOut, "Permission error") {
			t.Fatalf("delete error: err=%v stderr=%q", err, errOut)
		}
	})
}

// --- service token handler ---

func TestServiceTokenHandlerCreateListDelete(t *testing.T) {
	silenceTTY(t)

	t.Run("Create", func(t *testing.T) {
		var got *domain.ServiceToken
		create := &fakeCreateToken{execute: func(_ context.Context, req *domain.ServiceToken) (*domain.ServiceToken, error) {
			got = req
			return &domain.ServiceToken{ID: "tok-1", Name: req.Name}, nil
		}}
		h := NewServiceTokenHandler(create, &fakeListTokens{}, &fakeGetToken{}, &fakeDeleteToken{},
			&fakeListApps{}, &fakeGetEnvs{}, formatters.NewServiceTokenFormatter(), factory.NewServiceTokenFactory())

		out, _, err := runCLI(t, tokenCreateSpec, h.Create,
			"--name", "ci", "--app-id", "app-1", "--env-type-id", "env-1",
			"--read", "--write", "--expires-in-days", "30")
		if err != nil {
			t.Fatalf("create returned error: %v", err)
		}
		if got.Name != "ci" || got.AppID != "app-1" || got.EnvTypeID != "env-1" || got.ExpiresInDays != 30 {
			t.Fatalf("request = %+v", got)
		}
		if got.Permissions == nil || !got.Permissions.Read || !got.Permissions.Write {
			t.Fatalf("permissions = %+v", got.Permissions)
		}
		if !strings.Contains(out, "created successfully") {
			t.Fatalf("missing create output in %q", out)
		}

		out, _, err = runCLI(t, tokenCreateSpec, h.Create, "--json", "--name", "ci", "--app-id", "app-1", "--env-type-id", "env-1")
		if err != nil || !strings.Contains(out, "tok-1") {
			t.Fatalf("create json: err=%v out=%q", err, out)
		}
		if got.Permissions != nil {
			t.Fatalf("unset flags must leave permissions nil, got %+v", got.Permissions)
		}

		out, _, err = runCLI(t, tokenCreateSpec, h.Create, "--json")
		if err == nil || !strings.Contains(out, "name must be provided") {
			t.Fatalf("create json without name: err=%v out=%q", err, out)
		}

		_, _, err = runCLI(t, tokenCreateSpec, h.Create)
		if err == nil || !strings.Contains(err.Error(), "name, app-id and env-type-id are required") {
			t.Fatalf("create without flags on non-terminal stdin: %v", err)
		}
	})

	t.Run("CreateErrors", func(t *testing.T) {
		for _, tc := range []struct {
			name string
			err  error
			want string
		}{
			{"validation", serviceTokenUseCase.NewServiceTokenValidationError("bad", nil), "Validation error"},
			{"notFound", serviceTokenUseCase.NewServiceTokenNotFoundError("missing", nil), "Service token not found"},
			{"accessDenied", &serviceTokenUseCase.ServiceTokenError{Code: serviceTokenUseCase.ServiceTokenErrorCodeAccessDenied, Message: "denied"}, "Access denied"},
			{"service", serviceTokenUseCase.NewServiceTokenServiceError("down", nil), "Service error"},
			{"plain", errors.New("boom"), "Unexpected error"},
		} {
			t.Run(tc.name, func(t *testing.T) {
				create := &fakeCreateToken{execute: func(context.Context, *domain.ServiceToken) (*domain.ServiceToken, error) {
					return nil, tc.err
				}}
				h := NewServiceTokenHandler(create, &fakeListTokens{}, &fakeGetToken{}, &fakeDeleteToken{},
					&fakeListApps{}, &fakeGetEnvs{}, formatters.NewServiceTokenFormatter(), factory.NewServiceTokenFactory())
				_, errOut, err := runCLI(t, tokenCreateSpec, h.Create, "--name", "ci", "--app-id", "app-1", "--env-type-id", "env-1")
				if err == nil || !strings.Contains(errOut, tc.want) {
					t.Fatalf("want %q on stderr, got err=%v stderr=%q", tc.want, err, errOut)
				}
			})
		}

		create := &fakeCreateToken{execute: func(context.Context, *domain.ServiceToken) (*domain.ServiceToken, error) {
			return nil, errors.New("boom")
		}}
		h := NewServiceTokenHandler(create, &fakeListTokens{}, &fakeGetToken{}, &fakeDeleteToken{},
			&fakeListApps{}, &fakeGetEnvs{}, formatters.NewServiceTokenFormatter(), factory.NewServiceTokenFactory())
		out, _, err := runCLI(t, tokenCreateSpec, h.Create, "--json", "--name", "ci")
		if err == nil || !strings.Contains(out, `"error"`) {
			t.Fatalf("want JSON error, got err=%v out=%q", err, out)
		}
	})

	t.Run("List", func(t *testing.T) {
		list := &fakeListTokens{execute: func(context.Context) ([]domain.ServiceToken, error) {
			return []domain.ServiceToken{{ID: "tok-1", Name: "ci"}}, nil
		}}
		h := NewServiceTokenHandler(&fakeCreateToken{}, list, &fakeGetToken{}, &fakeDeleteToken{},
			&fakeListApps{}, &fakeGetEnvs{}, formatters.NewServiceTokenFormatter(), factory.NewServiceTokenFactory())

		out, _, err := runCLI(t, tokenListSpec, h.List)
		if err != nil || !strings.Contains(out, "ci") {
			t.Fatalf("list: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, tokenListSpec, h.List, "--json")
		if err != nil || !strings.Contains(out, "tok-1") {
			t.Fatalf("list json: err=%v out=%q", err, out)
		}

		listErr := &fakeListTokens{execute: func(context.Context) ([]domain.ServiceToken, error) {
			return nil, serviceTokenUseCase.NewServiceTokenServiceError("down", nil)
		}}
		hErr := NewServiceTokenHandler(&fakeCreateToken{}, listErr, &fakeGetToken{}, &fakeDeleteToken{},
			&fakeListApps{}, &fakeGetEnvs{}, formatters.NewServiceTokenFormatter(), factory.NewServiceTokenFactory())
		_, errOut, err := runCLI(t, tokenListSpec, hErr.List)
		if err == nil || !strings.Contains(errOut, "Service error") {
			t.Fatalf("list error: err=%v stderr=%q", err, errOut)
		}
	})

	t.Run("Get", func(t *testing.T) {
		get := &fakeGetToken{execute: func(_ context.Context, id string) (*domain.ServiceToken, error) {
			return &domain.ServiceToken{ID: id, Name: "ci"}, nil
		}}
		h := NewServiceTokenHandler(&fakeCreateToken{}, &fakeListTokens{}, get, &fakeDeleteToken{},
			&fakeListApps{}, &fakeGetEnvs{}, formatters.NewServiceTokenFormatter(), factory.NewServiceTokenFactory())

		out, _, err := runCLI(t, tokenIDSpec, h.Get, "--id", "tok-1")
		if err != nil || !strings.Contains(out, "ci") {
			t.Fatalf("get: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, tokenIDSpec, h.Get, "--json", "--id", "tok-1")
		if err != nil || !strings.Contains(out, "tok-1") {
			t.Fatalf("get json: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, tokenIDSpec, h.Get, "--json")
		if err == nil || !strings.Contains(out, "id must be provided") {
			t.Fatalf("get json without id: err=%v out=%q", err, out)
		}

		_, _, err = runCLI(t, tokenIDSpec, h.Get)
		if err == nil || !strings.Contains(err.Error(), "id is required") {
			t.Fatalf("get without id on non-terminal stdin: %v", err)
		}

		getErr := &fakeGetToken{execute: func(context.Context, string) (*domain.ServiceToken, error) {
			return nil, serviceTokenUseCase.NewServiceTokenNotFoundError("missing", nil)
		}}
		hErr := NewServiceTokenHandler(&fakeCreateToken{}, &fakeListTokens{}, getErr, &fakeDeleteToken{},
			&fakeListApps{}, &fakeGetEnvs{}, formatters.NewServiceTokenFormatter(), factory.NewServiceTokenFactory())
		_, errOut, err := runCLI(t, tokenIDSpec, hErr.Get, "--id", "tok-1")
		if err == nil || !strings.Contains(errOut, "Service token not found") {
			t.Fatalf("get error: err=%v stderr=%q", err, errOut)
		}
	})

	t.Run("Delete", func(t *testing.T) {
		var gotID string
		deleteToken := &fakeDeleteToken{execute: func(_ context.Context, id string) error {
			gotID = id
			return nil
		}}
		h := NewServiceTokenHandler(&fakeCreateToken{}, &fakeListTokens{}, &fakeGetToken{}, deleteToken,
			&fakeListApps{}, &fakeGetEnvs{}, formatters.NewServiceTokenFormatter(), factory.NewServiceTokenFactory())

		out, _, err := runCLI(t, tokenIDSpec, h.Delete, "--id", "tok-1")
		if err != nil || !strings.Contains(out, "tok-1") {
			t.Fatalf("delete: err=%v out=%q", err, out)
		}
		if gotID != "tok-1" {
			t.Fatalf("token id = %q", gotID)
		}

		out, _, err = runCLI(t, tokenIDSpec, h.Delete, "--json", "--id", "tok-1")
		if err != nil || !strings.Contains(out, "Service token deleted successfully") {
			t.Fatalf("delete json: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, tokenIDSpec, h.Delete, "--json")
		if err == nil || !strings.Contains(out, "id must be provided") {
			t.Fatalf("delete json without id: err=%v out=%q", err, out)
		}

		_, _, err = runCLI(t, tokenIDSpec, h.Delete)
		if err == nil || !strings.Contains(err.Error(), "id is required") {
			t.Fatalf("delete without id on non-terminal stdin: %v", err)
		}

		deleteErr := &fakeDeleteToken{execute: func(context.Context, string) error {
			return &serviceTokenUseCase.ServiceTokenError{Code: serviceTokenUseCase.ServiceTokenErrorCodeValidation, Message: "bad id"}
		}}
		hErr := NewServiceTokenHandler(&fakeCreateToken{}, &fakeListTokens{}, &fakeGetToken{}, deleteErr,
			&fakeListApps{}, &fakeGetEnvs{}, formatters.NewServiceTokenFormatter(), factory.NewServiceTokenFactory())
		_, errOut, err := runCLI(t, tokenIDSpec, hErr.Delete, "--id", "tok-1")
		if err == nil || !strings.Contains(errOut, "Validation error") {
			t.Fatalf("delete error: err=%v stderr=%q", err, errOut)
		}
	})
}

// --- init handler ---

func TestInitHandlerInit(t *testing.T) {
	silenceTTY(t)

	t.Run("JSON", func(t *testing.T) {
		called := false
		h := NewInitHandler(&fakeInit{executeWithOptions: func(_ context.Context, _, appID, envTypeID string) (initUseCase.InitResult, error) {
			called = true
			if appID != "app-1" || envTypeID != "env-1" {
				t.Errorf("options = %q/%q", appID, envTypeID)
			}
			return initUseCase.InitResult{
				Path:        "envsyncrc.toml",
				AppID:       appID,
				EnvTypeID:   envTypeID,
				AppName:     "payments",
				EnvTypeName: "Development",
			}, nil
		}}, formatters.NewInitFormatter())

		out, _, err := runCLI(t, initSpec, h.Init, "--json", "--app-id", "app-1", "--env-type-id", "env-1")
		if err != nil || !called || !strings.Contains(out, "envsyncrc.toml") || !strings.Contains(out, `"app_name": "payments"`) {
			t.Fatalf("init json: err=%v called=%v out=%q", err, called, out)
		}

		_, _, err = runCLI(t, initSpec, h.Init, "--json")
		if err == nil || !strings.Contains(err.Error(), "app-id and env-type-id are required") {
			t.Fatalf("init json without ids: %v", err)
		}

		_, _, err = runCLI(t, initSpec, h.Init)
		if err == nil || !strings.Contains(err.Error(), "app-id and env-type-id are required") {
			t.Fatalf("non-interactive init without ids: %v", err)
		}
	})

	t.Run("SuccessAndErrors", func(t *testing.T) {
		initUC := &fakeInit{executeWithOptions: func(_ context.Context, config, appID, envTypeID string) (initUseCase.InitResult, error) {
			if config != "envsyncrc.toml" || appID != "app-1" || envTypeID != "env-1" {
				t.Errorf("options = %q/%q/%q", config, appID, envTypeID)
			}
			return initUseCase.InitResult{Path: "envsyncrc.toml"}, nil
		}}
		h := NewInitHandler(initUC, formatters.NewInitFormatter())
		out, _, err := runCLI(t, initSpec, h.Init, "--config", "envsyncrc.toml", "--app-id", "app-1", "--env-type-id", "env-1")
		if err != nil || !strings.Contains(out, "Configuration written to") {
			t.Fatalf("init: err=%v out=%q", err, out)
		}

		for _, tc := range []struct {
			name string
			err  error
			want string
		}{
			{"validation", initUseCase.NewValidationError("bad", "p", nil), "Validation error"},
			{"filesystem", initUseCase.NewFileSystemError("io", "p", nil), "File system error"},
			{"permission", initUseCase.NewPermissionError("denied", "p", nil), "Permission error"},
			{"alreadyExists", initUseCase.NewAlreadyExistsError("exists", "p", nil), "already exists"},
			{"notFound", initUseCase.NewNotFoundError("missing", nil), "Not found error"},
			{"service", initUseCase.NewServiceError("down", nil), "Service error"},
			{"network", initUseCase.NewNetworkError("offline", nil), "Network error"},
			{"tui", initUseCase.NewTUIError("render", nil), "TUI error"},
			{"cancelled", initUseCase.NewCancelledError("stop", nil), "Operation cancelled"},
			{"timeout", initUseCase.NewTimeoutError("slow", nil), "Operation timed out"},
			{"plain", errors.New("boom"), "Unexpected error"},
		} {
			t.Run(tc.name, func(t *testing.T) {
				initErr := &fakeInit{executeWithOptions: func(context.Context, string, string, string) (initUseCase.InitResult, error) {
					return initUseCase.InitResult{}, tc.err
				}}
				hErr := NewInitHandler(initErr, formatters.NewInitFormatter())
				_, errOut, err := runCLI(t, initSpec, hErr.Init, "--app-id", "app-1", "--env-type-id", "env-1")
				if err == nil || !strings.Contains(errOut, tc.want) {
					t.Fatalf("want %q on stderr, got err=%v stderr=%q", tc.want, err, errOut)
				}
			})
		}
	})
}

// --- gen-pem handler ---

func TestGenPEMKeyHandlerGeneratePEMKey(t *testing.T) {
	silenceTTY(t)

	var got string
	h := NewGenPEMKeyHandler(&fakeGenKeyPair{generate: func(_ context.Context, output string) error {
		got = output
		return nil
	}})
	if _, _, err := runCLI(t, genPemSpec, h.GeneratePEMKey, "--output", "key.pem"); err != nil {
		t.Fatalf("generate: %v", err)
	}
	if got != "key.pem" {
		t.Fatalf("output path = %q", got)
	}

	genErr := &fakeGenKeyPair{generate: func(context.Context, string) error { return errors.New("no entropy") }}
	hErr := NewGenPEMKeyHandler(genErr)
	if _, _, err := runCLI(t, genPemSpec, hErr.GeneratePEMKey, "--output", "key.pem"); err == nil || !strings.Contains(err.Error(), "no entropy") {
		t.Fatalf("want generate error, got %v", err)
	}
}

// --- export handler ---

func TestExportHandlerExport(t *testing.T) {
	silenceTTY(t)

	t.Run("FlagErrors", func(t *testing.T) {
		h := NewExportHandler(&fakeExport{})
		if _, _, err := runCLI(t, exportSpec, h.Export, "--app-id", "app-1"); err == nil || !strings.Contains(err.Error(), "--app-id is not supported") {
			t.Fatalf("app-id error: %v", err)
		}
		if _, _, err := runCLI(t, exportSpec, h.Export, "--env-type-id", "env-1"); err == nil || !strings.Contains(err.Error(), "--env-type-id is not supported") {
			t.Fatalf("env-type-id error: %v", err)
		}
		if _, _, err := runCLI(t, exportSpec, h.Export, "--env", "staging", "--env-type", "prod"); err == nil || !strings.Contains(err.Error(), "only one of --env or --env-type") {
			t.Fatalf("env conflict: %v", err)
		}
	})

	t.Run("LegacyEnvType", func(t *testing.T) {
		var got exportUseCase.ExportOptions
		export := &fakeExport{execute: func(_ context.Context, opts exportUseCase.ExportOptions) (exportUseCase.ExportResult, error) {
			got = opts
			return exportUseCase.ExportResult{Format: "dotenv", Environment: map[string]string{"GREETING": "hello"}}, nil
		}}
		h := NewExportHandler(export)

		out, _, err := runCLI(t, exportSpec, h.Export, "--env-type", "legacy", "--app", "payments")
		if err != nil || !strings.Contains(out, "GREETING=hello") {
			t.Fatalf("export dotenv: err=%v out=%q", err, out)
		}
		if got.EnvName != "legacy" || got.AppName != "payments" {
			t.Fatalf("options = %+v", got)
		}
	})

	t.Run("FormatsAndOutput", func(t *testing.T) {
		export := &fakeExport{execute: func(context.Context, exportUseCase.ExportOptions) (exportUseCase.ExportResult, error) {
			return exportUseCase.ExportResult{
				Format:         "json",
				ResolvedAppID:  "app-1",
				SecretsEnabled: true,
				Environment:    map[string]string{"GREETING": "hello"},
			}, nil
		}}
		h := NewExportHandler(export)

		out, _, err := runCLI(t, exportSpec, h.Export, "--app", "payments", "--env", "staging", "--format", "json")
		if err != nil || !strings.Contains(out, "environment") {
			t.Fatalf("export json: err=%v out=%q", err, out)
		}

		target := filepath.Join(t.TempDir(), "export.json")
		if _, _, err := runCLI(t, exportSpec, h.Export, "--app", "payments", "--format", "json", "--output", target); err != nil {
			t.Fatalf("export to file: %v", err)
		}
		if _, err := os.Stat(target); err != nil {
			t.Fatalf("output file: %v", err)
		}
	})

	t.Run("Errors", func(t *testing.T) {
		execErr := &fakeExport{execute: func(context.Context, exportUseCase.ExportOptions) (exportUseCase.ExportResult, error) {
			return exportUseCase.ExportResult{}, errors.New("upstream down")
		}}
		if _, _, err := runCLI(t, exportSpec, NewExportHandler(execErr).Export, "--app", "payments"); err == nil || !strings.Contains(err.Error(), "upstream down") {
			t.Fatalf("execute error: %v", err)
		}

		badFormat := &fakeExport{execute: func(context.Context, exportUseCase.ExportOptions) (exportUseCase.ExportResult, error) {
			return exportUseCase.ExportResult{Format: "yaml"}, nil
		}}
		if _, _, err := runCLI(t, exportSpec, NewExportHandler(badFormat).Export, "--app", "payments"); err == nil || !strings.Contains(err.Error(), "unsupported format") {
			t.Fatalf("serialize error: %v", err)
		}
	})
}

// --- rotation handler ---

func TestRotationHandlerPolicies(t *testing.T) {
	silenceTTY(t)

	newHandler := func(
		list rotationUseCase.ListPoliciesUseCase,
		get rotationUseCase.GetPolicyUseCase,
		trigger rotationUseCase.TriggerRotationUseCase,
		states rotationUseCase.GetRotationStatesUseCase,
		revoke rotationUseCase.RevokeExpiredCredentialsUseCase,
	) *RotationHandler {
		return &RotationHandler{
			listUseCase:    list,
			getUseCase:     get,
			triggerUseCase: trigger,
			statesUseCase:  states,
			revokeUseCase:  revoke,
			formatter:      formatters.NewRotationFormatter(),
		}
	}

	t.Run("List", func(t *testing.T) {
		h := newHandler(&fakeListPolicies{}, &fakeGetPolicy{}, &fakeTriggerRotation{}, &fakeRotationStates{}, &fakeRevokeExpired{})
		if _, _, err := runCLI(t, rotListSpec, h.List); err != nil {
			t.Fatalf("list: %v", err)
		}
		if _, _, err := runCLI(t, rotListSpec, h.List, "--json"); err != nil {
			t.Fatalf("list json: %v", err)
		}

		listErr := &fakeListPolicies{execute: func(context.Context, *sdk.GetRotationPoliciesRequest) (sdk.RotationPoliciesResponse, error) {
			return sdk.RotationPoliciesResponse{}, errors.New("upstream down")
		}}
		hErr := newHandler(listErr, &fakeGetPolicy{}, &fakeTriggerRotation{}, &fakeRotationStates{}, &fakeRevokeExpired{})
		if _, _, err := runCLI(t, rotListSpec, hErr.List); err == nil || !strings.Contains(err.Error(), "upstream down") {
			t.Fatalf("list error: %v", err)
		}
		out, _, err := runCLI(t, rotListSpec, hErr.List, "--json")
		if err == nil || !strings.Contains(out, `"error"`) {
			t.Fatalf("list json error: err=%v out=%q", err, out)
		}
	})

	t.Run("GetTriggerStates", func(t *testing.T) {
		h := newHandler(&fakeListPolicies{}, &fakeGetPolicy{}, &fakeTriggerRotation{}, &fakeRotationStates{}, &fakeRevokeExpired{})
		if _, _, err := runCLI(t, rotIDSpec, h.Get, "--id", "pol-1"); err != nil {
			t.Fatalf("get: %v", err)
		}
		if _, _, err := runCLI(t, rotIDSpec, h.Get, "--json", "--id", "pol-1"); err != nil {
			t.Fatalf("get json: %v", err)
		}
		if _, _, err := runCLI(t, rotIDSpec, h.Trigger, "--id", "pol-1"); err != nil {
			t.Fatalf("trigger: %v", err)
		}
		if _, _, err := runCLI(t, rotIDSpec, h.Trigger, "--json", "--id", "pol-1"); err != nil {
			t.Fatalf("trigger json: %v", err)
		}
		if _, _, err := runCLI(t, rotIDSpec, h.States, "--id", "pol-1"); err != nil {
			t.Fatalf("states: %v", err)
		}
		if _, _, err := runCLI(t, rotIDSpec, h.States, "--json", "--id", "pol-1"); err != nil {
			t.Fatalf("states json: %v", err)
		}

		for _, tc := range []struct {
			name   string
			action cli.ActionFunc
		}{
			{"get", h.Get},
			{"trigger", h.Trigger},
			{"states", h.States},
		} {
			t.Run(tc.name+"WithoutID", func(t *testing.T) {
				if _, _, err := runCLI(t, rotIDSpec, tc.action); err == nil || !strings.Contains(err.Error(), "Rotation policy ID is required") {
					t.Fatalf("want missing-id error, got %v", err)
				}
			})
		}

		getErr := &fakeGetPolicy{execute: func(context.Context, string) (*sdk.RotationPolicyResponse, error) {
			return nil, errors.New("upstream down")
		}}
		hErr := newHandler(&fakeListPolicies{}, getErr, &fakeTriggerRotation{}, &fakeRotationStates{}, &fakeRevokeExpired{})
		_, errOut, err := runCLI(t, rotIDSpec, hErr.Get, "--id", "pol-1")
		if err == nil || !strings.Contains(errOut, "upstream down") {
			t.Fatalf("get error: err=%v stderr=%q", err, errOut)
		}
	})

	t.Run("RevokeExpired", func(t *testing.T) {
		h := newHandler(&fakeListPolicies{}, &fakeGetPolicy{}, &fakeTriggerRotation{}, &fakeRotationStates{}, &fakeRevokeExpired{})
		if _, _, err := runCLI(t, rotListSpec, h.RevokeExpired); err != nil {
			t.Fatalf("revoke: %v", err)
		}
		if _, _, err := runCLI(t, rotListSpec, h.RevokeExpired, "--json"); err != nil {
			t.Fatalf("revoke json: %v", err)
		}

		revokeErr := &fakeRevokeExpired{execute: func(context.Context) (*sdk.RevokeOldCredentialResponse, error) {
			return nil, errors.New("upstream down")
		}}
		hErr := newHandler(&fakeListPolicies{}, &fakeGetPolicy{}, &fakeTriggerRotation{}, &fakeRotationStates{}, revokeErr)
		if _, _, err := runCLI(t, rotListSpec, hErr.RevokeExpired); err == nil {
			t.Fatal("want revoke error")
		}
	})
}

// --- team handler ---

func TestTeamHandlerCRUD(t *testing.T) {
	silenceTTY(t)

	newHandler := func(repo repository.TeamRepository) *TeamHandler {
		return &TeamHandler{repo: repo, formatter: formatters.NewBaseFormatter()}
	}

	t.Run("List", func(t *testing.T) {
		roleID := "role-1"
		repo := &fakeTeamRepo{list: func(context.Context) ([]repository.TeamResponse, error) {
			return []repository.TeamResponse{
				{ID: "team-1", Name: "platform", Color: "blue", RoleID: &roleID},
				{ID: "team-2", Name: "security", Color: "red"},
			}, nil
		}}
		h := newHandler(repo)

		out, _, err := runCLI(t, teamListSpec, h.List)
		if err != nil || !strings.Contains(out, "platform") || !strings.Contains(out, "none") {
			t.Fatalf("list: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, teamListSpec, h.List, "--json")
		if err != nil || !strings.Contains(out, "security") {
			t.Fatalf("list json: err=%v out=%q", err, out)
		}

		listErr := &fakeTeamRepo{list: func(context.Context) ([]repository.TeamResponse, error) {
			return nil, errors.New("upstream down")
		}}
		if _, _, err := runCLI(t, teamListSpec, newHandler(listErr).List); err == nil {
			t.Fatal("want list error")
		}
	})

	t.Run("Create", func(t *testing.T) {
		var got map[string]any
		repo := &fakeTeamRepo{create: func(_ context.Context, payload map[string]any) (repository.TeamResponse, error) {
			got = payload
			return repository.TeamResponse{ID: "team-1"}, nil
		}}
		h := newHandler(repo)

		out, _, err := runCLI(t, teamCreateSpec, h.Create, "--name", "platform", "--description", "the platform team", "--color", "blue")
		if err != nil || !strings.Contains(out, "Team created: team-1") {
			t.Fatalf("create: err=%v out=%q", err, out)
		}
		if got["name"] != "platform" || got["description"] != "the platform team" || got["color"] != "blue" {
			t.Fatalf("payload = %v", got)
		}

		out, _, err = runCLI(t, teamCreateSpec, h.Create, "--json", "--name", "platform")
		if err != nil || !strings.Contains(out, "team-1") {
			t.Fatalf("create json: err=%v out=%q", err, out)
		}

		createErr := &fakeTeamRepo{create: func(context.Context, map[string]any) (repository.TeamResponse, error) {
			return repository.TeamResponse{}, errors.New("upstream down")
		}}
		if _, _, err := runCLI(t, teamCreateSpec, newHandler(createErr).Create, "--name", "platform"); err == nil {
			t.Fatal("want create error")
		}
	})

	t.Run("UpdateDelete", func(t *testing.T) {
		var gotID string
		var gotPayload map[string]any
		repo := &fakeTeamRepo{update: func(_ context.Context, id string, payload map[string]any) error {
			gotID, gotPayload = id, payload
			return nil
		}}
		h := newHandler(repo)

		out, _, err := runCLI(t, teamUpdateSpec, h.Update, "--id", "team-1", "--name", "platform", "--color", "blue")
		if err != nil || !strings.Contains(out, "Team updated: team-1") {
			t.Fatalf("update: err=%v out=%q", err, out)
		}
		if gotID != "team-1" || gotPayload["name"] != "platform" || gotPayload["color"] != "blue" {
			t.Fatalf("update payload = %v %v", gotID, gotPayload)
		}
		if _, ok := gotPayload["description"]; ok {
			t.Fatalf("unset flag must not enter the payload: %v", gotPayload)
		}

		updateErr := &fakeTeamRepo{update: func(context.Context, string, map[string]any) error { return errors.New("upstream down") }}
		if _, _, err := runCLI(t, teamUpdateSpec, newHandler(updateErr).Update, "--id", "team-1"); err == nil {
			t.Fatal("want update error")
		}

		repoDel := &fakeTeamRepo{delete: func(_ context.Context, id string) error {
			if id != "team-1" {
				t.Errorf("team id = %q", id)
			}
			return nil
		}}
		out, _, err = runCLI(t, teamDeleteSpec, newHandler(repoDel).Delete, "--id", "team-1")
		if err != nil || !strings.Contains(out, "Team deleted: team-1") {
			t.Fatalf("delete: err=%v out=%q", err, out)
		}

		deleteErr := &fakeTeamRepo{delete: func(context.Context, string) error { return errors.New("upstream down") }}
		if _, _, err := runCLI(t, teamDeleteSpec, newHandler(deleteErr).Delete, "--id", "team-1"); err == nil {
			t.Fatal("want delete error")
		}
	})

	t.Run("MembersAndRoles", func(t *testing.T) {
		repo := &fakeTeamRepo{
			addMember:    func(context.Context, string, string) error { return nil },
			removeMember: func(context.Context, string, string) error { return nil },
			assignRole:   func(context.Context, string, string) error { return nil },
			unassignRole: func(context.Context, string) error { return nil },
		}
		h := newHandler(repo)

		if out, _, err := runCLI(t, teamMemberSpec, h.AddMember, "--id", "team-1", "--user-id", "user-1"); err != nil || !strings.Contains(out, "Member added") {
			t.Fatalf("add member: err=%v out=%q", err, out)
		}
		if out, _, err := runCLI(t, teamMemberSpec, h.RemoveMember, "--id", "team-1", "--user-id", "user-1"); err != nil || !strings.Contains(out, "Member removed") {
			t.Fatalf("remove member: err=%v out=%q", err, out)
		}
		if out, _, err := runCLI(t, teamRoleSpec, h.AssignRole, "--id", "team-1", "--role-id", "role-1"); err != nil || !strings.Contains(out, "Role assigned") {
			t.Fatalf("assign role: err=%v out=%q", err, out)
		}
		if out, _, err := runCLI(t, teamDeleteSpec, h.UnassignRole, "--id", "team-1"); err != nil || !strings.Contains(out, "Role removed") {
			t.Fatalf("unassign role: err=%v out=%q", err, out)
		}

		failing := &fakeTeamRepo{
			addMember:    func(context.Context, string, string) error { return errors.New("upstream down") },
			removeMember: func(context.Context, string, string) error { return errors.New("upstream down") },
			assignRole:   func(context.Context, string, string) error { return errors.New("upstream down") },
			unassignRole: func(context.Context, string) error { return errors.New("upstream down") },
		}
		hErr := newHandler(failing)
		for name, action := range map[string]cli.ActionFunc{
			"addMember":    hErr.AddMember,
			"removeMember": hErr.RemoveMember,
			"assignRole":   hErr.AssignRole,
			"unassignRole": hErr.UnassignRole,
		} {
			if _, _, err := runCLI(t, flagSpec{strs: []string{"id", "user-id", "role-id"}}, action, "--id", "team-1", "--user-id", "user-1", "--role-id", "role-1"); err == nil {
				t.Fatalf("want %s error", name)
			}
		}
	})
}

// --- change request handler ---

func TestRequestHandlerLifecycle(t *testing.T) {
	silenceTTY(t)

	newHandler := func(repo repository.ChangeRequestRepository) *RequestHandler {
		return &RequestHandler{repo: repo, formatter: formatters.NewBaseFormatter()}
	}

	t.Run("CreateDirect", func(t *testing.T) {
		var got map[string]any
		repo := &fakeChangeRequestRepo{createDirect: func(_ context.Context, payload map[string]any) (repository.ChangeRequestResponse, error) {
			got = payload
			return repository.ChangeRequestResponse{ID: "cr-1"}, nil
		}}
		h := newHandler(repo)

		out, _, err := runCLI(t, crDirectSpec, h.CreateDirect,
			"--app-id", "app-1", "--target-env-type-id", "env-1", "--title", "rotate", "--message", "please",
			"--env-key", "API_URL", "--env-operation", "set", "--env-value", "https://api.example.com",
			"--secret-key", "TOKEN_TTL", "--secret-operation", "set", "--secret-value", "placeholder-value")
		if err != nil || !strings.Contains(out, "Change request created: cr-1") {
			t.Fatalf("create direct: err=%v out=%q", err, out)
		}
		if got["app_id"] != "app-1" || got["title"] != "rotate" {
			t.Fatalf("payload = %v", got)
		}
		if _, ok := got["envs"]; !ok {
			t.Fatalf("envs missing from payload: %v", got)
		}
		if _, ok := got["secrets"]; !ok {
			t.Fatalf("secrets missing from payload: %v", got)
		}

		out, _, err = runCLI(t, crDirectSpec, h.CreateDirect, "--json", "--app-id", "app-1", "--title", "rotate")
		if err != nil || !strings.Contains(out, "cr-1") {
			t.Fatalf("create direct json: err=%v out=%q", err, out)
		}
		if _, ok := got["envs"]; ok {
			t.Fatalf("unset keys must not enter the payload: %v", got)
		}

		createErr := &fakeChangeRequestRepo{createDirect: func(context.Context, map[string]any) (repository.ChangeRequestResponse, error) {
			return repository.ChangeRequestResponse{}, errors.New("upstream down")
		}}
		if _, _, err := runCLI(t, crDirectSpec, newHandler(createErr).CreateDirect, "--app-id", "app-1"); err == nil {
			t.Fatal("want create error")
		}
	})

	t.Run("CreateDirectMultiEntry", func(t *testing.T) {
		var got map[string]any
		repo := &fakeChangeRequestRepo{createDirect: func(_ context.Context, payload map[string]any) (repository.ChangeRequestResponse, error) {
			got = payload
			return repository.ChangeRequestResponse{ID: "cr-multi"}, nil
		}}
		h := newHandler(repo)
		out, _, err := runCLI(t, crDirectSpec, h.CreateDirect,
			"--app-id", "app-1", "--target-env-type-id", "env-1", "--title", "batch", "--message", "please",
			"--env", "API_URL=https://api.example.com", "--env", "LOG_LEVEL=info",
			"--secret", "TOKEN_TTL=placeholder-value")
		if err != nil || !strings.Contains(out, "cr-multi") {
			t.Fatalf("multi create: err=%v out=%q", err, out)
		}
		envs, _ := got["envs"].([]map[string]any)
		secrets, _ := got["secrets"].([]map[string]any)
		if len(envs) != 2 || len(secrets) != 1 {
			t.Fatalf("want 2 envs and 1 secret, got payload=%v", got)
		}
		_, errOut, err := runCLI(t, crDirectSpec, h.CreateDirect,
			"--app-id", "app-1", "--target-env-type-id", "env-1", "--title", "batch", "--message", "please",
			"--secret", "not-a-pair")
		if err == nil || !strings.Contains(err.Error(), "invalid --secret entry") {
			t.Fatalf("want invalid secret error, got err=%v stderr=%q", err, errOut)
		}
		if strings.Contains(err.Error(), "not-a-pair") || strings.Contains(errOut, "not-a-pair") {
			t.Fatalf("secret pair must not be echoed: err=%v stderr=%q", err, errOut)
		}
	})

	t.Run("CreatePromotion", func(t *testing.T) {
		repo := &fakeChangeRequestRepo{createPromotion: func(context.Context, map[string]any) (repository.ChangeRequestResponse, error) {
			return repository.ChangeRequestResponse{ID: "cr-2"}, nil
		}}
		h := newHandler(repo)

		out, _, err := runCLI(t, crPromoSpec, h.CreatePromotion, "--app-id", "app-1", "--source-env-type-id", "env-1", "--target-env-type-id", "env-2", "--title", "promote")
		if err != nil || !strings.Contains(out, "Promotion request created: cr-2") {
			t.Fatalf("create promotion: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, crPromoSpec, h.CreatePromotion, "--json", "--app-id", "app-1")
		if err != nil || !strings.Contains(out, "cr-2") {
			t.Fatalf("create promotion json: err=%v out=%q", err, out)
		}

		createErr := &fakeChangeRequestRepo{createPromotion: func(context.Context, map[string]any) (repository.ChangeRequestResponse, error) {
			return repository.ChangeRequestResponse{}, errors.New("upstream down")
		}}
		if _, _, err := runCLI(t, crPromoSpec, newHandler(createErr).CreatePromotion, "--app-id", "app-1"); err == nil {
			t.Fatal("want create error")
		}
	})

	t.Run("List", func(t *testing.T) {
		repo := &fakeChangeRequestRepo{list: func(context.Context) ([]repository.ChangeRequestResponse, error) {
			return []repository.ChangeRequestResponse{{ID: "cr-1", RequestKind: "direct", Status: "pending", AppID: "app-1", Title: "rotate"}}, nil
		}}
		h := newHandler(repo)

		out, _, err := runCLI(t, crListSpec, h.List)
		if err != nil || !strings.Contains(out, "cr-1") || !strings.Contains(out, "pending") {
			t.Fatalf("list: err=%v out=%q", err, out)
		}

		out, _, err = runCLI(t, crListSpec, h.List, "--json")
		if err != nil || !strings.Contains(out, "rotate") {
			t.Fatalf("list json: err=%v out=%q", err, out)
		}

		listErr := &fakeChangeRequestRepo{list: func(context.Context) ([]repository.ChangeRequestResponse, error) {
			return nil, errors.New("upstream down")
		}}
		if _, _, err := runCLI(t, crListSpec, newHandler(listErr).List); err == nil {
			t.Fatal("want list error")
		}
	})

	t.Run("ReviewActions", func(t *testing.T) {
		repo := &fakeChangeRequestRepo{
			get: func(context.Context, string) (repository.ChangeRequestResponse, error) {
				return repository.ChangeRequestResponse{ID: "cr-1", Title: "rotate", Status: "pending"}, nil
			},
			approve: func(context.Context, string) (repository.ChangeRequestResponse, error) {
				return repository.ChangeRequestResponse{ID: "cr-1"}, nil
			},
			reject: func(context.Context, string, string) (repository.ChangeRequestResponse, error) {
				return repository.ChangeRequestResponse{ID: "cr-1"}, nil
			},
			cancel: func(context.Context, string) (repository.ChangeRequestResponse, error) {
				return repository.ChangeRequestResponse{ID: "cr-1"}, nil
			},
		}
		h := newHandler(repo)

		out, _, err := runCLI(t, crIDSpec, h.Get, "--id", "cr-1")
		if err != nil || !strings.Contains(out, "Request cr-1") {
			t.Fatalf("get: err=%v out=%q", err, out)
		}
		out, _, err = runCLI(t, crIDSpec, h.Get, "--json", "--id", "cr-1")
		if err != nil || !strings.Contains(out, "cr-1") {
			t.Fatalf("get json: err=%v out=%q", err, out)
		}
		if out, _, err := runCLI(t, crIDSpec, h.Approve, "--id", "cr-1"); err != nil || !strings.Contains(out, "approved") {
			t.Fatalf("approve: err=%v out=%q", err, out)
		}
		if out, _, err := runCLI(t, crIDSpec, h.Approve, "--json", "--id", "cr-1"); err != nil || !strings.Contains(out, "cr-1") {
			t.Fatalf("approve json: err=%v out=%q", err, out)
		}
		if out, _, err := runCLI(t, crRejectSpec, h.Reject, "--id", "cr-1", "--reason", "wrong env"); err != nil || !strings.Contains(out, "rejected") {
			t.Fatalf("reject: err=%v out=%q", err, out)
		}
		if out, _, err := runCLI(t, crRejectSpec, h.Reject, "--json", "--id", "cr-1", "--reason", "wrong env"); err != nil || !strings.Contains(out, "cr-1") {
			t.Fatalf("reject json: err=%v out=%q", err, out)
		}
		if out, _, err := runCLI(t, crIDSpec, h.Cancel, "--id", "cr-1"); err != nil || !strings.Contains(out, "cancelled") {
			t.Fatalf("cancel: err=%v out=%q", err, out)
		}
		if out, _, err := runCLI(t, crIDSpec, h.Cancel, "--json", "--id", "cr-1"); err != nil || !strings.Contains(out, "cr-1") {
			t.Fatalf("cancel json: err=%v out=%q", err, out)
		}

		failing := &fakeChangeRequestRepo{
			get: func(context.Context, string) (repository.ChangeRequestResponse, error) {
				return repository.ChangeRequestResponse{}, errors.New("upstream down")
			},
			approve: func(context.Context, string) (repository.ChangeRequestResponse, error) {
				return repository.ChangeRequestResponse{}, errors.New("upstream down")
			},
			reject: func(context.Context, string, string) (repository.ChangeRequestResponse, error) {
				return repository.ChangeRequestResponse{}, errors.New("upstream down")
			},
			cancel: func(context.Context, string) (repository.ChangeRequestResponse, error) {
				return repository.ChangeRequestResponse{}, errors.New("upstream down")
			},
		}
		hErr := newHandler(failing)
		for name, action := range map[string]cli.ActionFunc{
			"get":     hErr.Get,
			"approve": hErr.Approve,
			"reject":  hErr.Reject,
			"cancel":  hErr.Cancel,
		} {
			if _, _, err := runCLI(t, crIDSpec, action, "--id", "cr-1"); err == nil {
				t.Fatalf("want %s error", name)
			}
		}
	})
}
