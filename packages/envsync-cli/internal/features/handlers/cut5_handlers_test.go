package handlers

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	sdk "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	envUseCase "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/environment"
	rotationUseCase "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/rotation"
	serviceTokenUseCase "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/service_token"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/tui/factory"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
)

var (
	pitSpec         = flagSpec{bools: []string{"json"}, strs: []string{"kind", "app-id", "env-type-id", "from", "to", "pit-id", "message"}}
	mcpSpec         = flagSpec{bools: []string{"json", "enabled"}, strs: []string{"id", "value"}}
	acmeSpec        = flagSpec{bools: []string{"json"}, strs: []string{"id"}, ints: []string{"reason"}}
	apiKeySpec      = flagSpec{bools: []string{"json"}, strs: []string{"id", "name", "description"}}
	webhookSpec     = flagSpec{bools: []string{"json"}, strs: []string{"id"}}
	tokenVaultSpec  = flagSpec{bools: []string{"json", "enabled", "step-up"}, strs: []string{"q", "name", "host", "path", "id", "app-id", "env-type-id", "kind", "secret", "header-name", "env-name", "mcp-url"}}
	accessGroupSpec = flagSpec{bools: []string{"json", "step-up"}, strs: []string{"name", "app-id", "env-type-id"}}
	identitySpec    = flagSpec{bools: []string{"json"}, strs: []string{"id", "name", "kind", "device-key-file"}, ints: []string{"lifetime-seconds"}}
	envCreateSpec   = flagSpec{bools: []string{"json", "default", "protected"}, strs: []string{"name", "app-id", "color"}}
	envUpdateSpec   = flagSpec{bools: []string{"json", "default", "protected"}, strs: []string{"id", "name", "color"}}
	rotCreateSpec   = flagSpec{bools: []string{"json", "enabled"}, strs: []string{"app-id", "env-type-id", "variable-key", "engine", "schedule-cron", "connection-config"}, ints: []string{"dual-window-minutes"}}
	tokenRotateSpec = flagSpec{bools: []string{"json"}, strs: []string{"id"}, ints: []string{"grace-hours"}}
	accessEnvSpec   = flagSpec{bools: []string{"json"}, strs: []string{"env-type-id", "subject-id", "subject-type", "relation"}}
)

type fakePitAPI struct {
	envHistory     func(context.Context, *sdk.EnvHistoryRequest) (*sdk.EnvHistoryResponse, error)
	envDiff        func(context.Context, *sdk.EnvDiffRequest) (*sdk.EnvDiffResponse, error)
	envRollback    func(context.Context, *sdk.RollbackToPitRequest) (*sdk.RollbackResponse, error)
	secretHistory  func(context.Context, *sdk.SecretHistoryRequest) (*sdk.SecretHistoryResponse, error)
	secretDiff     func(context.Context, *sdk.SecretDiffRequest) (*sdk.SecretDiffResponse, error)
	secretRollback func(context.Context, *sdk.RollbackSecretsToPitRequest) (*sdk.RollbackSecretsResponse, error)
}

func (f *fakePitAPI) EnvHistory(ctx context.Context, req *sdk.EnvHistoryRequest) (*sdk.EnvHistoryResponse, error) {
	if f.envHistory != nil {
		return f.envHistory(ctx, req)
	}
	return &sdk.EnvHistoryResponse{}, nil
}
func (f *fakePitAPI) EnvDiff(ctx context.Context, req *sdk.EnvDiffRequest) (*sdk.EnvDiffResponse, error) {
	if f.envDiff != nil {
		return f.envDiff(ctx, req)
	}
	return &sdk.EnvDiffResponse{}, nil
}
func (f *fakePitAPI) EnvRollback(ctx context.Context, req *sdk.RollbackToPitRequest) (*sdk.RollbackResponse, error) {
	if f.envRollback != nil {
		return f.envRollback(ctx, req)
	}
	return &sdk.RollbackResponse{}, nil
}
func (f *fakePitAPI) SecretHistory(ctx context.Context, req *sdk.SecretHistoryRequest) (*sdk.SecretHistoryResponse, error) {
	if f.secretHistory != nil {
		return f.secretHistory(ctx, req)
	}
	return &sdk.SecretHistoryResponse{}, nil
}
func (f *fakePitAPI) SecretDiff(ctx context.Context, req *sdk.SecretDiffRequest) (*sdk.SecretDiffResponse, error) {
	if f.secretDiff != nil {
		return f.secretDiff(ctx, req)
	}
	return &sdk.SecretDiffResponse{}, nil
}
func (f *fakePitAPI) SecretRollback(ctx context.Context, req *sdk.RollbackSecretsToPitRequest) (*sdk.RollbackSecretsResponse, error) {
	if f.secretRollback != nil {
		return f.secretRollback(ctx, req)
	}
	return &sdk.RollbackSecretsResponse{}, nil
}

type fakeMcpAPI struct {
	list             func(context.Context) (*sdk.ListMcpAgentAccessResponse, error)
	approve          func(context.Context, string) (*sdk.McpAgentAccessMutationResponse, error)
	revoke           func(context.Context, string) (*sdk.McpAgentAccessMutationResponse, error)
	getDcr           func(context.Context) (*sdk.McpAgentDcrResponse, error)
	update           func(context.Context, *sdk.UpdateMcpAgentDcrRequest) (*sdk.McpAgentDcrResponse, error)
	listChanges      func(context.Context) (*sdk.ListMcpChangeRequestsResponse, error)
	approveChange    func(context.Context, string, string) (*sdk.ApproveMcpChangeResponse, error)
}

func (f *fakeMcpAPI) ListAgentAccess(ctx context.Context) (*sdk.ListMcpAgentAccessResponse, error) {
	if f.list != nil {
		return f.list(ctx)
	}
	return &sdk.ListMcpAgentAccessResponse{}, nil
}
func (f *fakeMcpAPI) ApproveAgentAccess(ctx context.Context, id string) (*sdk.McpAgentAccessMutationResponse, error) {
	if f.approve != nil {
		return f.approve(ctx, id)
	}
	return &sdk.McpAgentAccessMutationResponse{}, nil
}
func (f *fakeMcpAPI) RevokeAgentAccess(ctx context.Context, id string) (*sdk.McpAgentAccessMutationResponse, error) {
	if f.revoke != nil {
		return f.revoke(ctx, id)
	}
	return &sdk.McpAgentAccessMutationResponse{}, nil
}
func (f *fakeMcpAPI) GetAgentDcr(ctx context.Context) (*sdk.McpAgentDcrResponse, error) {
	if f.getDcr != nil {
		return f.getDcr(ctx)
	}
	return &sdk.McpAgentDcrResponse{}, nil
}
func (f *fakeMcpAPI) UpdateAgentDcr(ctx context.Context, req *sdk.UpdateMcpAgentDcrRequest) (*sdk.McpAgentDcrResponse, error) {
	if f.update != nil {
		return f.update(ctx, req)
	}
	return &sdk.McpAgentDcrResponse{}, nil
}
func (f *fakeMcpAPI) ListChangeRequests(ctx context.Context) (*sdk.ListMcpChangeRequestsResponse, error) {
	if f.listChanges != nil {
		return f.listChanges(ctx)
	}
	return &sdk.ListMcpChangeRequestsResponse{}, nil
}
func (f *fakeMcpAPI) ApproveChangeRequest(ctx context.Context, id, value string) (*sdk.ApproveMcpChangeResponse, error) {
	if f.approveChange != nil {
		return f.approveChange(ctx, id, value)
	}
	return &sdk.ApproveMcpChangeResponse{Id: id, Status: "approved"}, nil
}

type fakeAcmeAPI struct {
	listEab       func(context.Context) (sdk.AcmeEabListResponse, error)
	createEab     func(context.Context) (*sdk.AcmeEabCreatedResponse, error)
	listCerts     func(context.Context) (sdk.AcmeCertificateListResponse, error)
	revokeCert    func(context.Context, string, *sdk.RevokeAcmeCertificateRequest) (*sdk.RevokeAcmeCertificateResponse, error)
}

func (f *fakeAcmeAPI) ListEab(ctx context.Context) (sdk.AcmeEabListResponse, error) {
	if f.listEab != nil {
		return f.listEab(ctx)
	}
	return sdk.AcmeEabListResponse{}, nil
}
func (f *fakeAcmeAPI) CreateEab(ctx context.Context) (*sdk.AcmeEabCreatedResponse, error) {
	if f.createEab != nil {
		return f.createEab(ctx)
	}
	return &sdk.AcmeEabCreatedResponse{Id: "eab-1", Kid: "kid-1", HmacKey: "printed-once"}, nil
}
func (f *fakeAcmeAPI) ListCertificates(ctx context.Context) (sdk.AcmeCertificateListResponse, error) {
	if f.listCerts != nil {
		return f.listCerts(ctx)
	}
	return sdk.AcmeCertificateListResponse{}, nil
}
func (f *fakeAcmeAPI) RevokeCertificate(ctx context.Context, id string, req *sdk.RevokeAcmeCertificateRequest) (*sdk.RevokeAcmeCertificateResponse, error) {
	if f.revokeCert != nil {
		return f.revokeCert(ctx, id, req)
	}
	return &sdk.RevokeAcmeCertificateResponse{Id: id, SerialHex: "aa"}, nil
}

type fakeApiKeyAPI struct {
	list   func(context.Context) (sdk.ApiKeysResponse, error)
	create func(context.Context, *sdk.CreateApiKeyRequest) (*sdk.CreateApiKeyResponse, error)
	revoke func(context.Context, string) error
}

func (f *fakeApiKeyAPI) List(ctx context.Context) (sdk.ApiKeysResponse, error) {
	if f.list != nil {
		return f.list(ctx)
	}
	return sdk.ApiKeysResponse{}, nil
}
func (f *fakeApiKeyAPI) Create(ctx context.Context, req *sdk.CreateApiKeyRequest) (*sdk.CreateApiKeyResponse, error) {
	if f.create != nil {
		return f.create(ctx, req)
	}
	return &sdk.CreateApiKeyResponse{Id: "key-1", Key: "printed-once"}, nil
}
func (f *fakeApiKeyAPI) Revoke(ctx context.Context, id string) error {
	if f.revoke != nil {
		return f.revoke(ctx, id)
	}
	return nil
}

type fakeWebhookAPI struct {
	test func(context.Context, string) (*sdk.TestWebhookResponse, error)
}

func (f *fakeWebhookAPI) Test(ctx context.Context, id string) (*sdk.TestWebhookResponse, error) {
	if f.test != nil {
		return f.test(ctx, id)
	}
	return &sdk.TestWebhookResponse{}, nil
}

type fakeTokenVaultAPI struct {
	settings          func(context.Context) (*sdk.TokenVaultFlags, error)
	setEnabled        func(context.Context, *sdk.SetTokenVaultEnabledRequest) (*sdk.TokenVaultFlags, error)
	listAccess        func(context.Context, *sdk.ListTokenVaultAccessRequest) (*sdk.ListTokenVaultAccessResponse, error)
	getAccess         func(context.Context, string) (*sdk.TokenVaultAccessGroup, error)
	createAccess      func(context.Context, *sdk.CreateAccessGroupRequest) (*sdk.TokenVaultAccessGroup, error)
	inject            func(context.Context, string, *sdk.InjectTokenVaultAccessRequest) (*sdk.InjectTokenVaultAccessResponse, error)
	resolveEnv        func(context.Context, string) (*sdk.ResolveTokenVaultAccessEnvResponse, error)
	updateAccess      func(context.Context, string, *sdk.UpdateAccessGroupRequest) error
	deleteAccess      func(context.Context, string) error
	addIntegration    func(context.Context, string, *sdk.AddAccessGroupIntegrationRequest) (*sdk.AccessGroupIntegration, error)
	deleteIntegration func(context.Context, string, string) (*sdk.DeleteTokenVaultAccessIntegrationResponse, error)
}

func (f *fakeTokenVaultAPI) Settings(ctx context.Context) (*sdk.TokenVaultFlags, error) {
	if f.settings != nil {
		return f.settings(ctx)
	}
	return &sdk.TokenVaultFlags{Enabled: true}, nil
}
func (f *fakeTokenVaultAPI) SetEnabled(ctx context.Context, req *sdk.SetTokenVaultEnabledRequest) (*sdk.TokenVaultFlags, error) {
	if f.setEnabled != nil {
		return f.setEnabled(ctx, req)
	}
	return &sdk.TokenVaultFlags{}, nil
}
func (f *fakeTokenVaultAPI) ListAccess(ctx context.Context, req *sdk.ListTokenVaultAccessRequest) (*sdk.ListTokenVaultAccessResponse, error) {
	if f.listAccess != nil {
		return f.listAccess(ctx, req)
	}
	return &sdk.ListTokenVaultAccessResponse{}, nil
}
func (f *fakeTokenVaultAPI) GetAccess(ctx context.Context, name string) (*sdk.TokenVaultAccessGroup, error) {
	if f.getAccess != nil {
		return f.getAccess(ctx, name)
	}
	return &sdk.TokenVaultAccessGroup{Name: name}, nil
}
func (f *fakeTokenVaultAPI) CreateAccess(ctx context.Context, req *sdk.CreateAccessGroupRequest) (*sdk.TokenVaultAccessGroup, error) {
	if f.createAccess != nil {
		return f.createAccess(ctx, req)
	}
	return &sdk.TokenVaultAccessGroup{Name: req.Name}, nil
}
func (f *fakeTokenVaultAPI) Inject(ctx context.Context, name string, req *sdk.InjectTokenVaultAccessRequest) (*sdk.InjectTokenVaultAccessResponse, error) {
	if f.inject != nil {
		return f.inject(ctx, name, req)
	}
	return &sdk.InjectTokenVaultAccessResponse{}, nil
}
func (f *fakeTokenVaultAPI) ResolveEnv(ctx context.Context, name string) (*sdk.ResolveTokenVaultAccessEnvResponse, error) {
	if f.resolveEnv != nil {
		return f.resolveEnv(ctx, name)
	}
	return &sdk.ResolveTokenVaultAccessEnvResponse{}, nil
}
func (f *fakeTokenVaultAPI) UpdateAccess(ctx context.Context, name string, req *sdk.UpdateAccessGroupRequest) error {
	if f.updateAccess != nil {
		return f.updateAccess(ctx, name, req)
	}
	return nil
}
func (f *fakeTokenVaultAPI) DeleteAccess(ctx context.Context, name string) error {
	if f.deleteAccess != nil {
		return f.deleteAccess(ctx, name)
	}
	return nil
}
func (f *fakeTokenVaultAPI) AddIntegration(ctx context.Context, name string, req *sdk.AddAccessGroupIntegrationRequest) (*sdk.AccessGroupIntegration, error) {
	if f.addIntegration != nil {
		return f.addIntegration(ctx, name, req)
	}
	return &sdk.AccessGroupIntegration{Id: "int-1", Name: name}, nil
}
func (f *fakeTokenVaultAPI) DeleteIntegration(ctx context.Context, name, id string) (*sdk.DeleteTokenVaultAccessIntegrationResponse, error) {
	if f.deleteIntegration != nil {
		return f.deleteIntegration(ctx, name, id)
	}
	return &sdk.DeleteTokenVaultAccessIntegrationResponse{Removed: true}, nil
}

type fakeAccessGroupRepo struct {
	list   func(context.Context) ([]repository.AccessGroupResponse, error)
	create func(context.Context, map[string]any) (repository.AccessGroupResponse, error)
	get    func(context.Context, string) (repository.AccessGroupResponse, error)
	update func(context.Context, string, map[string]any) (repository.AccessGroupResponse, error)
	delete func(context.Context, string) error
}

func (f *fakeAccessGroupRepo) List(ctx context.Context) ([]repository.AccessGroupResponse, error) {
	if f.list != nil {
		return f.list(ctx)
	}
	return nil, nil
}
func (f *fakeAccessGroupRepo) Create(ctx context.Context, payload map[string]any) (repository.AccessGroupResponse, error) {
	if f.create != nil {
		return f.create(ctx, payload)
	}
	return repository.AccessGroupResponse{Name: "g"}, nil
}
func (f *fakeAccessGroupRepo) Get(ctx context.Context, name string) (repository.AccessGroupResponse, error) {
	if f.get != nil {
		return f.get(ctx, name)
	}
	return repository.AccessGroupResponse{Name: name}, nil
}
func (f *fakeAccessGroupRepo) Update(ctx context.Context, name string, payload map[string]any) (repository.AccessGroupResponse, error) {
	if f.update != nil {
		return f.update(ctx, name, payload)
	}
	return repository.AccessGroupResponse{Name: name}, nil
}
func (f *fakeAccessGroupRepo) Delete(ctx context.Context, name string) error {
	if f.delete != nil {
		return f.delete(ctx, name)
	}
	return nil
}

type fakeIdentityRepo struct {
	list   func(context.Context) ([]repository.MachineIdentityResponse, error)
	create func(context.Context, map[string]any) (repository.MachineIdentityResponse, error)
	rotate func(context.Context, string) (repository.MachineIdentityResponse, error)
	revoke func(context.Context, string) error
}

func (f *fakeIdentityRepo) List(ctx context.Context) ([]repository.MachineIdentityResponse, error) {
	if f.list != nil {
		return f.list(ctx)
	}
	return nil, nil
}
func (f *fakeIdentityRepo) Create(ctx context.Context, payload map[string]any) (repository.MachineIdentityResponse, error) {
	if f.create != nil {
		return f.create(ctx, payload)
	}
	return repository.MachineIdentityResponse{ID: "id-1", Token: "printed-once"}, nil
}
func (f *fakeIdentityRepo) Rotate(ctx context.Context, id string) (repository.MachineIdentityResponse, error) {
	if f.rotate != nil {
		return f.rotate(ctx, id)
	}
	return repository.MachineIdentityResponse{ID: id, Token: "rotated-once"}, nil
}
func (f *fakeIdentityRepo) Revoke(ctx context.Context, id string) error {
	if f.revoke != nil {
		return f.revoke(ctx, id)
	}
	return nil
}

type fakeCreateEnv struct {
	execute func(context.Context, domain.EnvType) (domain.EnvType, error)
}

func (f *fakeCreateEnv) Execute(ctx context.Context, env domain.EnvType) (domain.EnvType, error) {
	if f.execute != nil {
		return f.execute(ctx, env)
	}
	return env, nil
}

type fakeUpdateEnv struct {
	execute func(context.Context, domain.EnvType) (domain.EnvType, error)
}

func (f *fakeUpdateEnv) Execute(ctx context.Context, env domain.EnvType) (domain.EnvType, error) {
	if f.execute != nil {
		return f.execute(ctx, env)
	}
	return env, nil
}

type fakeCreatePolicy struct {
	execute func(context.Context, *sdk.CreateRotationPolicyRequest) (*sdk.RotationPolicyResponse, error)
}

func (f *fakeCreatePolicy) Execute(ctx context.Context, req *sdk.CreateRotationPolicyRequest) (*sdk.RotationPolicyResponse, error) {
	if f.execute != nil {
		return f.execute(ctx, req)
	}
	return &sdk.RotationPolicyResponse{Id: "pol-1"}, nil
}

type fakeUpdatePolicy struct {
	execute func(context.Context, string, *sdk.UpdateRotationPolicyRequest) (*sdk.RotationPolicyResponse, error)
}

func (f *fakeUpdatePolicy) Execute(ctx context.Context, id string, req *sdk.UpdateRotationPolicyRequest) (*sdk.RotationPolicyResponse, error) {
	if f.execute != nil {
		return f.execute(ctx, id, req)
	}
	return &sdk.RotationPolicyResponse{Id: id}, nil
}

type fakeDeletePolicy struct {
	execute func(context.Context, string) error
}

func (f *fakeDeletePolicy) Execute(ctx context.Context, id string) error {
	if f.execute != nil {
		return f.execute(ctx, id)
	}
	return nil
}

type fakeRotateToken struct {
	execute func(context.Context, string, *int) (*domain.ServiceToken, error)
}

func (f *fakeRotateToken) Execute(ctx context.Context, id string, graceHours *int) (*domain.ServiceToken, error) {
	if f.execute != nil {
		return f.execute(ctx, id, graceHours)
	}
	return &domain.ServiceToken{ID: id, Name: "rotated"}, nil
}

type fakeAccessRepo struct {
	grantEnv  func(context.Context, string, string, string, string) error
	revokeEnv func(context.Context, string, string, string, string) error
	listEnv   func(context.Context, string) ([]repository.AppGrantResponse, error)
}

func (f *fakeAccessRepo) GrantAppAccess(context.Context, string, string, string, string) error {
	return nil
}
func (f *fakeAccessRepo) RevokeAppAccess(context.Context, string, string, string, string) error {
	return nil
}
func (f *fakeAccessRepo) ListAppGrants(context.Context, string) ([]repository.AppGrantResponse, error) {
	return nil, nil
}
func (f *fakeAccessRepo) EffectiveAppAccess(context.Context, string) ([]repository.EffectiveAccessResponse, error) {
	return nil, nil
}
func (f *fakeAccessRepo) GrantEnvTypeAccess(ctx context.Context, envTypeID, subjectID, subjectType, relation string) error {
	if f.grantEnv != nil {
		return f.grantEnv(ctx, envTypeID, subjectID, subjectType, relation)
	}
	return nil
}
func (f *fakeAccessRepo) RevokeEnvTypeAccess(ctx context.Context, envTypeID, subjectID, subjectType, relation string) error {
	if f.revokeEnv != nil {
		return f.revokeEnv(ctx, envTypeID, subjectID, subjectType, relation)
	}
	return nil
}
func (f *fakeAccessRepo) ListEnvTypeGrants(ctx context.Context, envTypeID string) ([]repository.AppGrantResponse, error) {
	if f.listEnv != nil {
		return f.listEnv(ctx, envTypeID)
	}
	return nil, nil
}

func TestPitHandlerHistoryDiffRollback(t *testing.T) {
	var gotKind string
	api := &fakePitAPI{
		envHistory: func(_ context.Context, req *sdk.EnvHistoryRequest) (*sdk.EnvHistoryResponse, error) {
			gotKind = "env"
			if req.AppId != "app-1" || req.EnvTypeId != "env-1" {
				t.Fatalf("env history scope = %+v", req)
			}
			return &sdk.EnvHistoryResponse{}, nil
		},
		secretDiff: func(_ context.Context, req *sdk.SecretDiffRequest) (*sdk.SecretDiffResponse, error) {
			gotKind = "secret"
			if req.FromPitId != "p1" || req.ToPitId != "p2" {
				t.Fatalf("secret diff = %+v", req)
			}
			return &sdk.SecretDiffResponse{}, nil
		},
		envRollback: func(_ context.Context, req *sdk.RollbackToPitRequest) (*sdk.RollbackResponse, error) {
			gotKind = "rollback-env"
			if req.PitId != "p9" {
				t.Fatalf("pit id = %s", req.PitId)
			}
			return &sdk.RollbackResponse{}, nil
		},
	}
	h := &PitHandler{api: api, formatter: formatters.NewBaseFormatter()}
	if _, _, err := runCLI(t, pitSpec, h.History, "--kind", "env", "--app-id", "app-1", "--env-type-id", "env-1"); err != nil {
		t.Fatalf("history: %v", err)
	}
	if gotKind != "env" {
		t.Fatalf("history kind = %s", gotKind)
	}
	if _, _, err := runCLI(t, pitSpec, h.Diff, "--kind", "secret", "--app-id", "app-1", "--env-type-id", "env-1", "--from", "p1", "--to", "p2"); err != nil {
		t.Fatalf("diff: %v", err)
	}
	if gotKind != "secret" {
		t.Fatalf("diff kind = %s", gotKind)
	}
	out, _, err := runCLI(t, pitSpec, h.Rollback, "--kind", "env", "--app-id", "app-1", "--env-type-id", "env-1", "--pit-id", "p9")
	if err != nil || !strings.Contains(out, "Rollback requested") {
		t.Fatalf("rollback: err=%v out=%q", err, out)
	}
	if _, _, err := runCLI(t, pitSpec, h.History, "--kind", "oops", "--app-id", "app-1", "--env-type-id", "env-1"); err == nil {
		t.Fatal("want invalid kind")
	}
}

func TestMcpHandlerAdmin(t *testing.T) {
	var approved, revoked string
	var enabled *bool
	api := &fakeMcpAPI{
		approve: func(_ context.Context, id string) (*sdk.McpAgentAccessMutationResponse, error) {
			approved = id
			return &sdk.McpAgentAccessMutationResponse{}, nil
		},
		revoke: func(_ context.Context, id string) (*sdk.McpAgentAccessMutationResponse, error) {
			revoked = id
			return &sdk.McpAgentAccessMutationResponse{}, nil
		},
		update: func(_ context.Context, req *sdk.UpdateMcpAgentDcrRequest) (*sdk.McpAgentDcrResponse, error) {
			enabled = req.Enabled
			return &sdk.McpAgentDcrResponse{}, nil
		},
	}
	h := &McpHandler{api: api, formatter: formatters.NewBaseFormatter()}
	if _, _, err := runCLI(t, mcpSpec, h.ListAgentAccess); err != nil {
		t.Fatalf("list: %v", err)
	}
	if _, _, err := runCLI(t, mcpSpec, h.ApproveAgentAccess, "--id", "acc-1"); err != nil || approved != "acc-1" {
		t.Fatalf("approve: err=%v id=%s", err, approved)
	}
	if _, _, err := runCLI(t, mcpSpec, h.RevokeAgentAccess, "--id", "acc-2"); err != nil || revoked != "acc-2" {
		t.Fatalf("revoke: err=%v id=%s", err, revoked)
	}
	if _, _, err := runCLI(t, mcpSpec, h.GetAgentDcr); err != nil {
		t.Fatalf("get dcr: %v", err)
	}
	if _, _, err := runCLI(t, mcpSpec, h.UpdateAgentDcr, "--enabled"); err != nil || enabled == nil || !*enabled {
		t.Fatalf("update dcr: err=%v enabled=%v", err, enabled)
	}
}

func TestMcpHandlerChangeRequests(t *testing.T) {
	var approvedID, approvedValue string
	api := &fakeMcpAPI{
		listChanges: func(context.Context) (*sdk.ListMcpChangeRequestsResponse, error) {
			return &sdk.ListMcpChangeRequestsResponse{Items: []*sdk.McpChangeRequestItem{{Id: "cr-1", Key: "DB_PASSWORD"}}}, nil
		},
		approveChange: func(_ context.Context, id, value string) (*sdk.ApproveMcpChangeResponse, error) {
			approvedID, approvedValue = id, value
			return &sdk.ApproveMcpChangeResponse{Id: id, Status: "approved"}, nil
		},
	}
	h := &McpHandler{api: api, formatter: formatters.NewBaseFormatter()}
	out, _, err := runCLI(t, mcpSpec, h.ListChangeRequests, "--json")
	if err != nil || !strings.Contains(out, "cr-1") {
		t.Fatalf("list changes: err=%v out=%q", err, out)
	}
	if _, _, err := runCLI(t, mcpSpec, h.ApproveChangeRequest, "--id", "cr-1", "--value", "printed-once"); err != nil {
		t.Fatalf("approve: %v", err)
	}
	if approvedID != "cr-1" || approvedValue != "printed-once" {
		t.Fatalf("approve id=%s value=%s", approvedID, approvedValue)
	}
	if _, _, err := runCLI(t, mcpSpec, h.ApproveChangeRequest); err == nil {
		t.Fatal("approve requires id")
	}
}

func TestAcmeHandlerEabAndRevoke(t *testing.T) {
	serial := "aabbcc"
	var revokedID string
	var revokedReason int
	api := &fakeAcmeAPI{
		listEab: func(context.Context) (sdk.AcmeEabListResponse, error) {
			return sdk.AcmeEabListResponse{{Id: "eab-1", Kid: "kid-listed"}}, nil
		},
		createEab: func(context.Context) (*sdk.AcmeEabCreatedResponse, error) {
			return &sdk.AcmeEabCreatedResponse{Id: "eab-2", Kid: "kid-new", HmacKey: "printed-once"}, nil
		},
		listCerts: func(context.Context) (sdk.AcmeCertificateListResponse, error) {
			return sdk.AcmeCertificateListResponse{{Id: "cert-1", SerialHex: &serial, Status: "valid"}}, nil
		},
		revokeCert: func(_ context.Context, id string, req *sdk.RevokeAcmeCertificateRequest) (*sdk.RevokeAcmeCertificateResponse, error) {
			revokedID = id
			if req != nil && req.Reason != nil {
				revokedReason = *req.Reason
			}
			return &sdk.RevokeAcmeCertificateResponse{Id: id, SerialHex: serial, RevokedBy: "user:1"}, nil
		},
	}
	h := &AcmeHandler{api: api, formatter: formatters.NewBaseFormatter()}
	out, _, err := runCLI(t, acmeSpec, h.ListEab)
	if err != nil || !strings.Contains(out, "kid-listed") {
		t.Fatalf("list eab: err=%v out=%q", err, out)
	}
	out, _, err = runCLI(t, acmeSpec, h.CreateEab)
	if err != nil || !strings.Contains(out, "printed-once") {
		t.Fatalf("create eab: err=%v out=%q", err, out)
	}
	out, _, err = runCLI(t, acmeSpec, h.ListCertificates)
	if err != nil || !strings.Contains(out, "cert-1") || !strings.Contains(out, "valid") {
		t.Fatalf("list certs: err=%v out=%q", err, out)
	}
	if _, _, err := runCLI(t, acmeSpec, h.RevokeCertificate, "--id", "cert-1", "--reason", "1"); err != nil {
		t.Fatalf("revoke: %v", err)
	}
	if revokedID != "cert-1" || revokedReason != 1 {
		t.Fatalf("revoke id=%s reason=%d", revokedID, revokedReason)
	}
	if _, _, err := runCLI(t, acmeSpec, h.RevokeCertificate); err == nil {
		t.Fatal("revoke requires id")
	}
}

func TestApiKeyAndWebhookHandlers(t *testing.T) {
	var created *sdk.CreateApiKeyRequest
	var revoked, tested string
	h := &ApiKeyHandler{api: &fakeApiKeyAPI{
		list: func(context.Context) (sdk.ApiKeysResponse, error) {
			return sdk.ApiKeysResponse{&sdk.ApiKeyResponse{Id: "k1", Description: "ci"}}, nil
		},
		create: func(_ context.Context, req *sdk.CreateApiKeyRequest) (*sdk.CreateApiKeyResponse, error) {
			created = req
			return &sdk.CreateApiKeyResponse{Id: "k2", Key: "printed-once"}, nil
		},
		revoke: func(_ context.Context, id string) error {
			revoked = id
			return nil
		},
	}, formatter: formatters.NewBaseFormatter()}
	out, _, err := runCLI(t, apiKeySpec, h.List)
	if err != nil || !strings.Contains(out, "k1") {
		t.Fatalf("list: err=%v out=%q", err, out)
	}
	out, _, err = runCLI(t, apiKeySpec, h.Create, "--name", "ci")
	if err != nil || created == nil || created.Name != "ci" || !strings.Contains(out, "printed-once") {
		t.Fatalf("create: err=%v out=%q created=%v", err, out, created)
	}
	if _, _, err := runCLI(t, apiKeySpec, h.Revoke, "--id", "k2"); err != nil || revoked != "k2" {
		t.Fatalf("revoke: err=%v id=%s", err, revoked)
	}

	wh := &WebhookHandler{api: &fakeWebhookAPI{test: func(_ context.Context, id string) (*sdk.TestWebhookResponse, error) {
		tested = id
		return &sdk.TestWebhookResponse{}, nil
	}}, formatter: formatters.NewBaseFormatter()}
	if _, _, err := runCLI(t, webhookSpec, wh.Test, "--id", "hook-1"); err != nil || tested != "hook-1" {
		t.Fatalf("webhook test: err=%v id=%s", err, tested)
	}
}

func TestTokenVaultHandlerAdmin(t *testing.T) {
	var enabled *bool
	var injectHost, injectName string
	api := &fakeTokenVaultAPI{
		setEnabled: func(_ context.Context, req *sdk.SetTokenVaultEnabledRequest) (*sdk.TokenVaultFlags, error) {
			enabled = req.Enabled
			return &sdk.TokenVaultFlags{Enabled: *req.Enabled}, nil
		},
		listAccess: func(_ context.Context, _ *sdk.ListTokenVaultAccessRequest) (*sdk.ListTokenVaultAccessResponse, error) {
			return &sdk.ListTokenVaultAccessResponse{AccessTrees: []*sdk.TokenVaultAccessGroup{{Id: "g1", Name: "research"}}}, nil
		},
		inject: func(_ context.Context, name string, req *sdk.InjectTokenVaultAccessRequest) (*sdk.InjectTokenVaultAccessResponse, error) {
			injectName, injectHost = name, req.Host
			return &sdk.InjectTokenVaultAccessResponse{}, nil
		},
	}
	h := &TokenVaultHandler{api: api, formatter: formatters.NewBaseFormatter()}
	if _, _, err := runCLI(t, tokenVaultSpec, h.Settings); err != nil {
		t.Fatalf("settings: %v", err)
	}
	if _, _, err := runCLI(t, tokenVaultSpec, h.Enable, "--enabled"); err != nil || enabled == nil || !*enabled {
		t.Fatalf("enable: err=%v enabled=%v", err, enabled)
	}
	out, _, err := runCLI(t, tokenVaultSpec, h.ListAccess)
	if err != nil || !strings.Contains(out, "research") {
		t.Fatalf("list: err=%v out=%q", err, out)
	}
	if _, _, err := runCLI(t, tokenVaultSpec, h.Inject, "--name", "research", "--host", "api.example.com"); err != nil {
		t.Fatalf("inject: %v", err)
	}
	if injectName != "research" || injectHost != "api.example.com" {
		t.Fatalf("inject name=%s host=%s", injectName, injectHost)
	}
	if _, _, err := runCLI(t, tokenVaultSpec, h.Inject, "--name", "research"); err == nil {
		t.Fatal("inject requires host")
	}
}

func TestTokenVaultHandlerUpdateDeleteAndIntegration(t *testing.T) {
	var updatedName string
	var deletedName string
	var addedKind *sdk.AddAccessGroupIntegrationRequestKind
	api := &fakeTokenVaultAPI{
		updateAccess: func(_ context.Context, name string, req *sdk.UpdateAccessGroupRequest) error {
			updatedName = name
			if req.StepUpRequired == nil || !*req.StepUpRequired {
				t.Fatal("expected step-up")
			}
			return nil
		},
		deleteAccess: func(_ context.Context, name string) error {
			deletedName = name
			return nil
		},
		addIntegration: func(_ context.Context, name string, req *sdk.AddAccessGroupIntegrationRequest) (*sdk.AccessGroupIntegration, error) {
			if name != "research" {
				t.Fatalf("name = %s", name)
			}
			addedKind = req.Kind
			return &sdk.AccessGroupIntegration{Id: "int-9", Name: name}, nil
		},
	}
	h := &TokenVaultHandler{api: api, formatter: formatters.NewBaseFormatter()}
	if _, _, err := runCLI(t, tokenVaultSpec, h.UpdateAccess, "--name", "research", "--step-up"); err != nil || updatedName != "research" {
		t.Fatalf("update: err=%v name=%s", err, updatedName)
	}
	if _, _, err := runCLI(t, tokenVaultSpec, h.DeleteAccess, "--name", "research"); err != nil || deletedName != "research" {
		t.Fatalf("delete: err=%v name=%s", err, deletedName)
	}
	out, _, err := runCLI(t, tokenVaultSpec, h.AddIntegration, "--name", "research", "--kind", "api_key", "--host", "api.example.com", "--secret", "tok")
	if err != nil || !strings.Contains(out, "int-9") {
		t.Fatalf("add integration: err=%v out=%q", err, out)
	}
	if addedKind == nil || *addedKind != sdk.AddAccessGroupIntegrationRequestKindApiKey {
		t.Fatalf("kind = %v", addedKind)
	}
	if _, _, err := runCLI(t, tokenVaultSpec, h.AddIntegration, "--name", "research", "--kind", "nope"); err == nil {
		t.Fatal("want invalid kind")
	}
}

func TestAccessGroupHandlerPersistsStepUp(t *testing.T) {
	var created, updated map[string]any
	repo := &fakeAccessGroupRepo{
		create: func(_ context.Context, payload map[string]any) (repository.AccessGroupResponse, error) {
			created = payload
			return repository.AccessGroupResponse{Name: "research", StepUpRequired: true}, nil
		},
		update: func(_ context.Context, name string, payload map[string]any) (repository.AccessGroupResponse, error) {
			updated = payload
			return repository.AccessGroupResponse{Name: name, StepUpRequired: true}, nil
		},
	}
	h := &AccessGroupHandler{repo: repo, formatter: formatters.NewBaseFormatter()}
	if _, _, err := runCLI(t, accessGroupSpec, h.Create, "--name", "research", "--step-up"); err != nil {
		t.Fatalf("create: %v", err)
	}
	if created["step_up_required"] != true {
		t.Fatalf("create payload = %v", created)
	}
	if _, _, err := runCLI(t, accessGroupSpec, h.Update, "--name", "research", "--step-up"); err != nil {
		t.Fatalf("update: %v", err)
	}
	if updated["step_up_required"] != true {
		t.Fatalf("update payload = %v", updated)
	}
}

func TestIdentityHandlerCreatePrintsTokenOnce(t *testing.T) {
	keyFile := filepath.Join(t.TempDir(), "device.pub")
	if err := os.WriteFile(keyFile, []byte("ssh-ed25519 AAAA"), 0o600); err != nil {
		t.Fatal(err)
	}
	var payload map[string]any
	repo := &fakeIdentityRepo{
		list: func(context.Context) ([]repository.MachineIdentityResponse, error) {
			return []repository.MachineIdentityResponse{{ID: "id-1", Name: "bot", Kind: "agent", Status: "active", Token: "must-not-list"}}, nil
		},
		create: func(_ context.Context, body map[string]any) (repository.MachineIdentityResponse, error) {
			payload = body
			return repository.MachineIdentityResponse{ID: "id-1", Token: "printed-once"}, nil
		},
	}
	h := &IdentityHandler{repo: repo, formatter: formatters.NewBaseFormatter()}
	out, _, err := runCLI(t, identitySpec, h.List)
	if err != nil || strings.Contains(out, "must-not-list") {
		t.Fatalf("list leaked token: err=%v out=%q", err, out)
	}
	out, _, err = runCLI(t, identitySpec, h.Create, "--name", "bot", "--kind", "agent", "--device-key-file", keyFile)
	if err != nil || !strings.Contains(out, "printed-once") {
		t.Fatalf("create: err=%v out=%q", err, out)
	}
	if payload["kind"] != "agent" || payload["device_key"] == nil {
		t.Fatalf("create payload = %v", payload)
	}
}

func TestEnvironmentHandlerCreateUpdate(t *testing.T) {
	var created, updated domain.EnvType
	h := NewEnvironmentHandler(&fakeGetEnvs{}, &fakeSwitchEnv{}, &fakeDeleteEnv{}, formatters.NewEnvFormatter(), factory.NewEnvFactory())
	h.createEnvUseCase = &fakeCreateEnv{execute: func(_ context.Context, env domain.EnvType) (domain.EnvType, error) {
		created = env
		env.ID = "env-new"
		return env, nil
	}}
	h.updateEnvUseCase = &fakeUpdateEnv{execute: func(_ context.Context, env domain.EnvType) (domain.EnvType, error) {
		updated = env
		return env, nil
	}}
	out, _, err := runCLI(t, envCreateSpec, h.CreateEnvironment, "--name", "staging", "--app-id", "app-1", "--protected")
	if err != nil || !strings.Contains(out, "env-new") {
		t.Fatalf("create: err=%v out=%q", err, out)
	}
	if created.Name != "staging" || !created.IsProtected {
		t.Fatalf("created = %+v", created)
	}
	if _, _, err := runCLI(t, envUpdateSpec, h.UpdateEnvironment, "--id", "env-new", "--name", "prod"); err != nil {
		t.Fatalf("update: %v", err)
	}
	if updated.ID != "env-new" || updated.Name != "prod" {
		t.Fatalf("updated = %+v", updated)
	}
}

func TestRotationHandlerCreateUpdateDelete(t *testing.T) {
	var created *sdk.CreateRotationPolicyRequest
	h := &RotationHandler{
		createUseCase: &fakeCreatePolicy{execute: func(_ context.Context, req *sdk.CreateRotationPolicyRequest) (*sdk.RotationPolicyResponse, error) {
			created = req
			return &sdk.RotationPolicyResponse{Id: "pol-1", VariableKey: req.VariableKey}, nil
		}},
		updateUseCase: &fakeUpdatePolicy{},
		deleteUseCase: &fakeDeletePolicy{},
		formatter:     formatters.NewRotationFormatter(),
	}
	if _, _, err := runCLI(t, rotCreateSpec, h.Create,
		"--app-id", "app-1", "--env-type-id", "env-1", "--variable-key", "DB_PASSWORD",
		"--engine", "postgres", "--schedule-cron", "0 * * * *"); err != nil {
		t.Fatalf("create: %v", err)
	}
	if created == nil || created.VariableKey != "DB_PASSWORD" {
		t.Fatalf("created = %+v", created)
	}
	if _, _, err := runCLI(t, rotCreateSpec, h.Create,
		"--app-id", "app-1", "--env-type-id", "env-1", "--variable-key", "MONGO_URL",
		"--engine", "mongodb", "--schedule-cron", "0 * * * *"); err != nil {
		t.Fatalf("mongodb create: %v", err)
	}
	if created == nil || created.EngineType != sdk.CreateRotationPolicyRequestEngineTypeMongodb {
		t.Fatalf("mongodb created = %+v", created)
	}
	if _, _, err := runCLI(t, rotCreateSpec, h.Create, "--engine", "mongo", "--app-id", "a", "--env-type-id", "e", "--variable-key", "k", "--schedule-cron", "*"); err == nil {
		t.Fatal("unknown engine alias mongo must be rejected")
	}
	rotMutateSpec := flagSpec{bools: []string{"json", "enabled"}, strs: []string{"id", "schedule-cron", "connection-config"}, ints: []string{"dual-window-minutes"}}
	if _, _, err := runCLI(t, rotMutateSpec, h.Update, "--id", "pol-1", "--schedule-cron", "0 0 * * *"); err != nil {
		t.Fatalf("update: %v", err)
	}
	if _, _, err := runCLI(t, rotMutateSpec, h.Delete, "--id", "pol-1"); err != nil {
		t.Fatalf("delete: %v", err)
	}
}

func TestServiceTokenHandlerRotate(t *testing.T) {
	var gotID string
	var grace *int
	h := NewServiceTokenHandler(&fakeCreateToken{}, &fakeListTokens{}, &fakeGetToken{}, &fakeDeleteToken{},
		&fakeListApps{}, &fakeGetEnvs{}, formatters.NewServiceTokenFormatter(), factory.NewServiceTokenFactory())
	h.rotateUseCase = &fakeRotateToken{execute: func(_ context.Context, id string, hours *int) (*domain.ServiceToken, error) {
		gotID = id
		grace = hours
		return &domain.ServiceToken{ID: id, Name: "ci"}, nil
	}}
	if _, _, err := runCLI(t, tokenRotateSpec, h.Rotate, "--id", "tok-1", "--grace-hours", "12"); err != nil {
		t.Fatalf("rotate: %v", err)
	}
	if gotID != "tok-1" || grace == nil || *grace != 12 {
		t.Fatalf("id=%s grace=%v", gotID, grace)
	}
}

func TestAccessHandlerEnvGrants(t *testing.T) {
	var granted [4]string
	repo := &fakeAccessRepo{
		grantEnv: func(_ context.Context, envTypeID, subjectID, subjectType, relation string) error {
			granted = [4]string{envTypeID, subjectID, subjectType, relation}
			return nil
		},
		listEnv: func(context.Context, string) ([]repository.AppGrantResponse, error) {
			return []repository.AppGrantResponse{{SubjectType: "user", SubjectID: "u1", Relation: "viewer"}}, nil
		},
	}
	h := &AccessHandler{repo: repo, formatter: formatters.NewBaseFormatter(), tui: factory.NewAccessFactory()}
	if _, _, err := runCLI(t, accessEnvSpec, h.GrantEnv, "--env-type-id", "env-1", "--subject-id", "u1", "--subject-type", "user", "--relation", "viewer"); err != nil {
		t.Fatalf("grant: %v", err)
	}
	if granted != [4]string{"env-1", "u1", "user", "viewer"} {
		t.Fatalf("granted = %v", granted)
	}
	out, _, err := runCLI(t, accessEnvSpec, h.GrantsEnv, "--env-type-id", "env-1")
	if err != nil || !strings.Contains(out, "u1") {
		t.Fatalf("list: err=%v out=%q", err, out)
	}
	if _, _, err := runCLI(t, accessEnvSpec, h.RevokeEnv, "--env-type-id", "env-1", "--subject-id", "u1", "--subject-type", "user", "--relation", "viewer"); err != nil {
		t.Fatalf("revoke: %v", err)
	}
}

var (
	_ envUseCase.CreateEnvUseCase                   = (*fakeCreateEnv)(nil)
	_ envUseCase.UpdateEnvUseCase                   = (*fakeUpdateEnv)(nil)
	_ rotationUseCase.CreatePolicyUseCase           = (*fakeCreatePolicy)(nil)
	_ rotationUseCase.UpdatePolicyUseCase           = (*fakeUpdatePolicy)(nil)
	_ rotationUseCase.DeletePolicyUseCase           = (*fakeDeletePolicy)(nil)
	_ serviceTokenUseCase.RotateServiceTokenUseCase = (*fakeRotateToken)(nil)
)
