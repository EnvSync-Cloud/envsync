package handlers

import (
	"context"
	"strings"

	"github.com/urfave/cli/v3"

	sdk "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
)

type tokenVaultAPI interface {
	Settings(ctx context.Context) (*sdk.TokenVaultFlags, error)
	SetEnabled(ctx context.Context, req *sdk.SetTokenVaultEnabledRequest) (*sdk.TokenVaultFlags, error)
	ListAccess(ctx context.Context, req *sdk.ListTokenVaultAccessRequest) (*sdk.ListTokenVaultAccessResponse, error)
	GetAccess(ctx context.Context, name string) (*sdk.TokenVaultAccessGroup, error)
	CreateAccess(ctx context.Context, req *sdk.CreateAccessGroupRequest) (*sdk.TokenVaultAccessGroup, error)
	Inject(ctx context.Context, name string, req *sdk.InjectTokenVaultAccessRequest) (*sdk.InjectTokenVaultAccessResponse, error)
	ResolveEnv(ctx context.Context, name string) (*sdk.ResolveTokenVaultAccessEnvResponse, error)
	UpdateAccess(ctx context.Context, name string, req *sdk.UpdateAccessGroupRequest) error
	DeleteAccess(ctx context.Context, name string) error
	AddIntegration(ctx context.Context, name string, req *sdk.AddAccessGroupIntegrationRequest) (*sdk.AccessGroupIntegration, error)
	DeleteIntegration(ctx context.Context, name, id string) (*sdk.DeleteTokenVaultAccessIntegrationResponse, error)
}

type liveTokenVaultAPI struct{}

func (liveTokenVaultAPI) Settings(ctx context.Context) (*sdk.TokenVaultFlags, error) {
	return repository.GetManagementClient().TokenVault.GetTokenVaultSettings(ctx)
}

func (liveTokenVaultAPI) SetEnabled(ctx context.Context, req *sdk.SetTokenVaultEnabledRequest) (*sdk.TokenVaultFlags, error) {
	return repository.GetManagementClient().TokenVault.SetTokenVaultEnabled(ctx, req)
}

func (liveTokenVaultAPI) ListAccess(ctx context.Context, req *sdk.ListTokenVaultAccessRequest) (*sdk.ListTokenVaultAccessResponse, error) {
	return repository.GetManagementClient().TokenVault.ListTokenVaultAccess(ctx, req)
}

func (liveTokenVaultAPI) GetAccess(ctx context.Context, name string) (*sdk.TokenVaultAccessGroup, error) {
	return repository.GetManagementClient().TokenVault.GetTokenVaultAccess(ctx, name)
}

func (liveTokenVaultAPI) CreateAccess(ctx context.Context, req *sdk.CreateAccessGroupRequest) (*sdk.TokenVaultAccessGroup, error) {
	return repository.GetManagementClient().TokenVault.CreateTokenVaultAccess(ctx, req)
}

func (liveTokenVaultAPI) Inject(ctx context.Context, name string, req *sdk.InjectTokenVaultAccessRequest) (*sdk.InjectTokenVaultAccessResponse, error) {
	return repository.GetManagementClient().TokenVault.InjectTokenVaultAccess(ctx, name, req)
}

func (liveTokenVaultAPI) ResolveEnv(ctx context.Context, name string) (*sdk.ResolveTokenVaultAccessEnvResponse, error) {
	return repository.GetManagementClient().TokenVault.ResolveTokenVaultAccessEnv(ctx, name)
}

func (liveTokenVaultAPI) UpdateAccess(ctx context.Context, name string, req *sdk.UpdateAccessGroupRequest) error {
	return repository.GetManagementClient().TokenVault.UpdateTokenVaultAccessGroup(ctx, name, req)
}

func (liveTokenVaultAPI) DeleteAccess(ctx context.Context, name string) error {
	return repository.GetManagementClient().TokenVault.DeleteTokenVaultAccessGroup(ctx, name, &sdk.DeleteTokenVaultAccessGroupRequest{})
}

func (liveTokenVaultAPI) AddIntegration(ctx context.Context, name string, req *sdk.AddAccessGroupIntegrationRequest) (*sdk.AccessGroupIntegration, error) {
	return repository.GetManagementClient().TokenVault.AddTokenVaultAccessIntegration(ctx, name, req)
}

func (liveTokenVaultAPI) DeleteIntegration(ctx context.Context, name, id string) (*sdk.DeleteTokenVaultAccessIntegrationResponse, error) {
	return repository.GetManagementClient().TokenVault.DeleteTokenVaultAccessIntegration(ctx, name, id)
}

type TokenVaultHandler struct {
	api       tokenVaultAPI
	formatter *formatters.BaseFormatter
}

func NewTokenVaultHandler() *TokenVaultHandler {
	return &TokenVaultHandler{api: liveTokenVaultAPI{}, formatter: formatters.NewBaseFormatter()}
}

func (h *TokenVaultHandler) Settings(ctx context.Context, cmd *cli.Command) error {
	result, err := h.api.Settings(ctx)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	return h.formatter.FormatJSON(cmd.Writer, result)
}

func (h *TokenVaultHandler) Enable(ctx context.Context, cmd *cli.Command) error {
	if !cmd.IsSet("enabled") {
		return h.formatter.FormatError(cmd.ErrWriter, "enabled is required")
	}
	enabled := cmd.Bool("enabled")
	result, err := h.api.SetEnabled(ctx, &sdk.SetTokenVaultEnabledRequest{Enabled: &enabled})
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	return h.formatter.FormatJSON(cmd.Writer, result)
}

func (h *TokenVaultHandler) ListAccess(ctx context.Context, cmd *cli.Command) error {
	req := &sdk.ListTokenVaultAccessRequest{}
	if q := strings.TrimSpace(cmd.String("q")); q != "" {
		req.ComponentsSchemasListTokenVaultAccessQuery = &sdk.ListTokenVaultAccessQuery{Q: &q}
	}
	result, err := h.api.ListAccess(ctx, req)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	for _, tree := range result.GetAccessTrees() {
		if tree == nil {
			continue
		}
		_, _ = cmd.Writer.Write([]byte(tree.Name + "\t" + tree.Id + "\n"))
	}
	return nil
}

func (h *TokenVaultHandler) GetAccess(ctx context.Context, cmd *cli.Command) error {
	name := cmd.String("name")
	if name == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "name is required")
	}
	result, err := h.api.GetAccess(ctx, name)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	return h.formatter.FormatJSON(cmd.Writer, result)
}

func (h *TokenVaultHandler) CreateAccess(ctx context.Context, cmd *cli.Command) error {
	name := strings.TrimSpace(cmd.String("name"))
	if name == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "name is required")
	}
	stepUp := cmd.Bool("step-up")
	req := &sdk.CreateAccessGroupRequest{Name: name, StepUpRequired: &stepUp}
	if appID := strings.TrimSpace(cmd.String("app-id")); appID != "" {
		req.AppId = &appID
	}
	if envTypeID := strings.TrimSpace(cmd.String("env-type-id")); envTypeID != "" {
		req.EnvTypeId = &envTypeID
	}
	result, err := h.api.CreateAccess(ctx, req)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Token Vault access group created: "+result.Name)
}

func (h *TokenVaultHandler) Inject(ctx context.Context, cmd *cli.Command) error {
	name := cmd.String("name")
	host := strings.TrimSpace(cmd.String("host"))
	if name == "" || host == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "name and host are required")
	}
	req := &sdk.InjectTokenVaultAccessRequest{Host: host}
	if path := strings.TrimSpace(cmd.String("path")); path != "" {
		req.Path = &path
	}
	result, err := h.api.Inject(ctx, name, req)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	return h.formatter.FormatJSON(cmd.Writer, result)
}

func (h *TokenVaultHandler) ResolveEnv(ctx context.Context, cmd *cli.Command) error {
	name := cmd.String("name")
	if name == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "name is required")
	}
	result, err := h.api.ResolveEnv(ctx, name)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	return h.formatter.FormatJSON(cmd.Writer, result)
}

func (h *TokenVaultHandler) UpdateAccess(ctx context.Context, cmd *cli.Command) error {
	name := strings.TrimSpace(cmd.String("name"))
	if name == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "name is required")
	}
	req := &sdk.UpdateAccessGroupRequest{}
	if cmd.IsSet("step-up") {
		stepUp := cmd.Bool("step-up")
		req.StepUpRequired = &stepUp
	}
	if appID := strings.TrimSpace(cmd.String("app-id")); appID != "" {
		req.AppId = &appID
	}
	if envTypeID := strings.TrimSpace(cmd.String("env-type-id")); envTypeID != "" {
		req.EnvTypeId = &envTypeID
	}
	if err := h.api.UpdateAccess(ctx, name, req); err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		result, err := h.api.GetAccess(ctx, name)
		if err != nil {
			return h.formatter.FormatError(cmd.ErrWriter, err.Error())
		}
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Token Vault access group updated: "+name)
}

func (h *TokenVaultHandler) DeleteAccess(ctx context.Context, cmd *cli.Command) error {
	name := strings.TrimSpace(cmd.String("name"))
	if name == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "name is required")
	}
	if err := h.api.DeleteAccess(ctx, name); err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, map[string]string{"deleted": name})
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Token Vault access group deleted: "+name)
}

func (h *TokenVaultHandler) AddIntegration(ctx context.Context, cmd *cli.Command) error {
	name := strings.TrimSpace(cmd.String("name"))
	kindRaw := strings.TrimSpace(cmd.String("kind"))
	if name == "" || kindRaw == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "name and kind are required")
	}
	kind, err := sdk.NewAddAccessGroupIntegrationRequestKindFromString(kindRaw)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, "kind must be api_key, header, oauth, or mcp")
	}
	req := &sdk.AddAccessGroupIntegrationRequest{Kind: &kind}
	if host := strings.TrimSpace(cmd.String("host")); host != "" {
		req.Host = &host
	}
	if secret := cmd.String("secret"); secret != "" {
		req.Secret = &secret
	}
	if headerName := strings.TrimSpace(cmd.String("header-name")); headerName != "" {
		req.HeaderName = &headerName
	}
	if envName := strings.TrimSpace(cmd.String("env-name")); envName != "" {
		req.EnvName = &envName
	}
	if mcpURL := strings.TrimSpace(cmd.String("mcp-url")); mcpURL != "" {
		req.McpUrl = &mcpURL
	}
	result, err := h.api.AddIntegration(ctx, name, req)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	id := ""
	if result != nil {
		id = result.Id
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Token Vault integration added: "+id)
}

func (h *TokenVaultHandler) DeleteIntegration(ctx context.Context, cmd *cli.Command) error {
	name := cmd.String("name")
	id := cmd.String("id")
	if name == "" || id == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "name and id are required")
	}
	result, err := h.api.DeleteIntegration(ctx, name, id)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Token Vault integration deleted: "+id)
}
