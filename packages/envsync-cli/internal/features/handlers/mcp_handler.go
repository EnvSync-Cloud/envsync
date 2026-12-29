package handlers

import (
	"context"

	"github.com/urfave/cli/v3"

	sdk "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
)

type mcpAPI interface {
	ListAgentAccess(ctx context.Context) (*sdk.ListMcpAgentAccessResponse, error)
	ApproveAgentAccess(ctx context.Context, id string) (*sdk.McpAgentAccessMutationResponse, error)
	RevokeAgentAccess(ctx context.Context, id string) (*sdk.McpAgentAccessMutationResponse, error)
	GetAgentDcr(ctx context.Context) (*sdk.McpAgentDcrResponse, error)
	UpdateAgentDcr(ctx context.Context, req *sdk.UpdateMcpAgentDcrRequest) (*sdk.McpAgentDcrResponse, error)
	ListChangeRequests(ctx context.Context) (*sdk.ListMcpChangeRequestsResponse, error)
	ApproveChangeRequest(ctx context.Context, id string, value string) (*sdk.ApproveMcpChangeResponse, error)
}

type liveMcpAPI struct{}

func (liveMcpAPI) ListAgentAccess(ctx context.Context) (*sdk.ListMcpAgentAccessResponse, error) {
	return repository.GetManagementClient().Mcp.ListMcpAgentAccess(ctx)
}

func (liveMcpAPI) ApproveAgentAccess(ctx context.Context, id string) (*sdk.McpAgentAccessMutationResponse, error) {
	return repository.GetManagementClient().Mcp.ApproveMcpAgentAccess(ctx, id)
}

func (liveMcpAPI) RevokeAgentAccess(ctx context.Context, id string) (*sdk.McpAgentAccessMutationResponse, error) {
	return repository.GetManagementClient().Mcp.RevokeMcpAgentAccess(ctx, id)
}

func (liveMcpAPI) GetAgentDcr(ctx context.Context) (*sdk.McpAgentDcrResponse, error) {
	return repository.GetManagementClient().Mcp.GetMcpAgentDcr(ctx)
}

func (liveMcpAPI) UpdateAgentDcr(ctx context.Context, req *sdk.UpdateMcpAgentDcrRequest) (*sdk.McpAgentDcrResponse, error) {
	return repository.GetManagementClient().Mcp.UpdateMcpAgentDcr(ctx, req)
}

func (liveMcpAPI) ListChangeRequests(ctx context.Context) (*sdk.ListMcpChangeRequestsResponse, error) {
	return repository.GetManagementClient().Mcp.ListMcpChangeRequests(ctx)
}

func (liveMcpAPI) ApproveChangeRequest(ctx context.Context, id string, value string) (*sdk.ApproveMcpChangeResponse, error) {
	// Nil is an omitted body. The approve route treats the body as optional and
	// only requires value when the change has no stored proposal.
	var body *sdk.ApproveMcpChangeRequestRequest
	if value != "" {
		body = &sdk.ApproveMcpChangeRequestRequest{Value: &value}
	}
	return repository.GetManagementClient().Mcp.ApproveMcpChangeRequest(ctx, id, body)
}

type McpHandler struct {
	api       mcpAPI
	formatter *formatters.BaseFormatter
}

func NewMcpHandler() *McpHandler {
	return &McpHandler{api: liveMcpAPI{}, formatter: formatters.NewBaseFormatter()}
}

func (h *McpHandler) ListAgentAccess(ctx context.Context, cmd *cli.Command) error {
	result, err := h.api.ListAgentAccess(ctx)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	return h.formatter.FormatJSON(cmd.Writer, result)
}

func (h *McpHandler) ApproveAgentAccess(ctx context.Context, cmd *cli.Command) error {
	id := cmd.String("id")
	if id == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "id is required")
	}
	result, err := h.api.ApproveAgentAccess(ctx, id)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "MCP agent access approved")
}

func (h *McpHandler) RevokeAgentAccess(ctx context.Context, cmd *cli.Command) error {
	id := cmd.String("id")
	if id == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "id is required")
	}
	result, err := h.api.RevokeAgentAccess(ctx, id)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "MCP agent access revoked")
}

func (h *McpHandler) GetAgentDcr(ctx context.Context, cmd *cli.Command) error {
	result, err := h.api.GetAgentDcr(ctx)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	return h.formatter.FormatJSON(cmd.Writer, result)
}

func (h *McpHandler) UpdateAgentDcr(ctx context.Context, cmd *cli.Command) error {
	if !cmd.IsSet("enabled") {
		return h.formatter.FormatError(cmd.ErrWriter, "enabled is required")
	}
	enabled := cmd.Bool("enabled")
	result, err := h.api.UpdateAgentDcr(ctx, &sdk.UpdateMcpAgentDcrRequest{Enabled: &enabled})
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	return h.formatter.FormatJSON(cmd.Writer, result)
}

func (h *McpHandler) ListChangeRequests(ctx context.Context, cmd *cli.Command) error {
	result, err := h.api.ListChangeRequests(ctx)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	return h.formatter.FormatJSON(cmd.Writer, result)
}

func (h *McpHandler) ApproveChangeRequest(ctx context.Context, cmd *cli.Command) error {
	id := cmd.String("id")
	if id == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "id is required")
	}
	result, err := h.api.ApproveChangeRequest(ctx, id, cmd.String("value"))
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "MCP change request approved")
}
