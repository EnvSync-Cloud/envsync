package handlers

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/urfave/cli/v3"

	sdk "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/rotation"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
)

type RotationHandler struct {
	listUseCase    rotation.ListPoliciesUseCase
	getUseCase     rotation.GetPolicyUseCase
	createUseCase  rotation.CreatePolicyUseCase
	updateUseCase  rotation.UpdatePolicyUseCase
	deleteUseCase  rotation.DeletePolicyUseCase
	triggerUseCase rotation.TriggerRotationUseCase
	statesUseCase  rotation.GetRotationStatesUseCase
	revokeUseCase  rotation.RevokeExpiredCredentialsUseCase
	formatter      *formatters.RotationFormatter
}

func NewRotationHandler() *RotationHandler {
	return &RotationHandler{
		listUseCase:    rotation.NewListPoliciesUseCase(),
		getUseCase:     rotation.NewGetPolicyUseCase(),
		createUseCase:  rotation.NewCreatePolicyUseCase(),
		updateUseCase:  rotation.NewUpdatePolicyUseCase(),
		deleteUseCase:  rotation.NewDeletePolicyUseCase(),
		triggerUseCase: rotation.NewTriggerRotationUseCase(),
		statesUseCase:  rotation.NewGetRotationStatesUseCase(),
		revokeUseCase:  rotation.NewRevokeExpiredCredentialsUseCase(),
		formatter:      formatters.NewRotationFormatter(),
	}
}

func (h *RotationHandler) List(ctx context.Context, cmd *cli.Command) error {
	req := &sdk.GetRotationPoliciesRequest{}

	policies, err := h.listUseCase.Execute(ctx, req)
	if err != nil {
		return h.formatError(cmd, err)
	}

	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, policies)
	}

	return h.formatter.FormatPolicyList(cmd.Writer, policies)
}

func (h *RotationHandler) Create(ctx context.Context, cmd *cli.Command) error {
	engine, err := sdk.NewCreateRotationPolicyRequestEngineTypeFromString(strings.TrimSpace(cmd.String("engine")))
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, "engine must be postgres, mysql, mongodb, or aws-iam")
	}
	req := &sdk.CreateRotationPolicyRequest{
		AppId:        cmd.String("app-id"),
		EnvTypeId:    cmd.String("env-type-id"),
		VariableKey:  cmd.String("variable-key"),
		EngineType:   engine,
		ScheduleCron: cmd.String("schedule-cron"),
	}
	if cmd.IsSet("dual-window-minutes") {
		minutes := int(cmd.Int("dual-window-minutes"))
		req.DualWindowMinutes = &minutes
	}
	if cmd.IsSet("enabled") {
		enabled := cmd.Bool("enabled")
		req.Enabled = &enabled
	}
	if raw := strings.TrimSpace(cmd.String("connection-config")); raw != "" {
		var cfg map[string]interface{}
		if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
			return h.formatter.FormatError(cmd.ErrWriter, "connection-config must be JSON")
		}
		req.ConnectionConfig = cfg
	}
	policy, err := h.createUseCase.Execute(ctx, req)
	if err != nil {
		return h.formatError(cmd, err)
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, policy)
	}
	return h.formatter.FormatPolicyDetail(cmd.Writer, policy)
}

func (h *RotationHandler) Update(ctx context.Context, cmd *cli.Command) error {
	id := cmd.String("id")
	if id == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "Rotation policy ID is required (--id)")
	}
	req := &sdk.UpdateRotationPolicyRequest{}
	if cmd.IsSet("schedule-cron") {
		cron := cmd.String("schedule-cron")
		req.ScheduleCron = &cron
	}
	if cmd.IsSet("dual-window-minutes") {
		minutes := int(cmd.Int("dual-window-minutes"))
		req.DualWindowMinutes = &minutes
	}
	if cmd.IsSet("enabled") {
		enabled := cmd.Bool("enabled")
		req.Enabled = &enabled
	}
	if raw := strings.TrimSpace(cmd.String("connection-config")); raw != "" {
		var cfg map[string]interface{}
		if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
			return h.formatter.FormatError(cmd.ErrWriter, "connection-config must be JSON")
		}
		req.ConnectionConfig = cfg
	}
	policy, err := h.updateUseCase.Execute(ctx, id, req)
	if err != nil {
		return h.formatError(cmd, err)
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, policy)
	}
	return h.formatter.FormatPolicyDetail(cmd.Writer, policy)
}

func (h *RotationHandler) Delete(ctx context.Context, cmd *cli.Command) error {
	id := cmd.String("id")
	if id == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "Rotation policy ID is required (--id)")
	}
	if err := h.deleteUseCase.Execute(ctx, id); err != nil {
		return h.formatError(cmd, err)
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, map[string]string{"id": id, "message": "Rotation policy deleted"})
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Rotation policy deleted: "+id)
}

func (h *RotationHandler) Get(ctx context.Context, cmd *cli.Command) error {
	id := cmd.String("id")
	if id == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "Rotation policy ID is required (--id)")
	}

	policy, err := h.getUseCase.Execute(ctx, id)
	if err != nil {
		return h.formatError(cmd, err)
	}

	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, policy)
	}

	return h.formatter.FormatPolicyDetail(cmd.Writer, policy)
}

func (h *RotationHandler) Trigger(ctx context.Context, cmd *cli.Command) error {
	id := cmd.String("id")
	if id == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "Rotation policy ID is required (--id)")
	}

	result, err := h.triggerUseCase.Execute(ctx, id)
	if err != nil {
		return h.formatError(cmd, err)
	}

	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}

	return h.formatter.FormatTriggerSuccess(cmd.Writer, result)
}

func (h *RotationHandler) States(ctx context.Context, cmd *cli.Command) error {
	id := cmd.String("id")
	if id == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "Rotation policy ID is required (--id)")
	}

	states, err := h.statesUseCase.Execute(ctx, id)
	if err != nil {
		return h.formatError(cmd, err)
	}

	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, states)
	}

	return h.formatter.FormatStatesList(cmd.Writer, states)
}

func (h *RotationHandler) RevokeExpired(ctx context.Context, cmd *cli.Command) error {
	result, err := h.revokeUseCase.Execute(ctx)
	if err != nil {
		return h.formatError(cmd, err)
	}

	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}

	return h.formatter.FormatRevokeSuccess(cmd.Writer, result)
}

func (h *RotationHandler) formatError(cmd *cli.Command, err error) error {
	if cmd.Bool("json") {
		return h.formatter.FormatJSONError(cmd.Writer, err)
	}
	return h.formatter.FormatError(cmd.ErrWriter, err.Error())
}
