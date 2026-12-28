package handlers

import (
	"context"
	"fmt"
	"strings"

	"github.com/urfave/cli/v3"

	sdk "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
)

type pitAPI interface {
	EnvHistory(ctx context.Context, req *sdk.EnvHistoryRequest) (*sdk.EnvHistoryResponse, error)
	EnvDiff(ctx context.Context, req *sdk.EnvDiffRequest) (*sdk.EnvDiffResponse, error)
	EnvRollback(ctx context.Context, req *sdk.RollbackToPitRequest) (*sdk.RollbackResponse, error)
	SecretHistory(ctx context.Context, req *sdk.SecretHistoryRequest) (*sdk.SecretHistoryResponse, error)
	SecretDiff(ctx context.Context, req *sdk.SecretDiffRequest) (*sdk.SecretDiffResponse, error)
	SecretRollback(ctx context.Context, req *sdk.RollbackSecretsToPitRequest) (*sdk.RollbackSecretsResponse, error)
}

type livePitAPI struct{}

func (livePitAPI) EnvHistory(ctx context.Context, req *sdk.EnvHistoryRequest) (*sdk.EnvHistoryResponse, error) {
	return repository.GetManagementClient().EnvironmentVariablesPointInTime.GetEnvHistory(ctx, req)
}

func (livePitAPI) EnvDiff(ctx context.Context, req *sdk.EnvDiffRequest) (*sdk.EnvDiffResponse, error) {
	return repository.GetManagementClient().EnvironmentVariablesPointInTime.GetEnvDiff(ctx, req)
}

func (livePitAPI) EnvRollback(ctx context.Context, req *sdk.RollbackToPitRequest) (*sdk.RollbackResponse, error) {
	return repository.GetManagementClient().EnvironmentVariablesRollback.RollbackEnvsToPitId(ctx, req)
}

func (livePitAPI) SecretHistory(ctx context.Context, req *sdk.SecretHistoryRequest) (*sdk.SecretHistoryResponse, error) {
	return repository.GetManagementClient().SecretsPointInTime.GetSecretHistory(ctx, req)
}

func (livePitAPI) SecretDiff(ctx context.Context, req *sdk.SecretDiffRequest) (*sdk.SecretDiffResponse, error) {
	return repository.GetManagementClient().SecretsPointInTime.GetSecretDiff(ctx, req)
}

func (livePitAPI) SecretRollback(ctx context.Context, req *sdk.RollbackSecretsToPitRequest) (*sdk.RollbackSecretsResponse, error) {
	return repository.GetManagementClient().SecretsRollback.RollbackSecretsToPitId(ctx, req)
}

type PitHandler struct {
	api       pitAPI
	formatter *formatters.BaseFormatter
}

func NewPitHandler() *PitHandler {
	return &PitHandler{api: livePitAPI{}, formatter: formatters.NewBaseFormatter()}
}

func (h *PitHandler) History(ctx context.Context, cmd *cli.Command) error {
	kind, appID, envTypeID, err := pitScope(cmd)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	var result any
	if kind == "secret" {
		result, err = h.api.SecretHistory(ctx, &sdk.SecretHistoryRequest{AppId: appID, EnvTypeId: envTypeID})
	} else {
		result, err = h.api.EnvHistory(ctx, &sdk.EnvHistoryRequest{AppId: appID, EnvTypeId: envTypeID})
	}
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	return h.formatter.FormatJSON(cmd.Writer, result)
}

func (h *PitHandler) Diff(ctx context.Context, cmd *cli.Command) error {
	kind, appID, envTypeID, err := pitScope(cmd)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	fromID := cmd.String("from")
	toID := cmd.String("to")
	if fromID == "" || toID == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "from and to PIT IDs are required")
	}
	var result any
	if kind == "secret" {
		result, err = h.api.SecretDiff(ctx, &sdk.SecretDiffRequest{AppId: appID, EnvTypeId: envTypeID, FromPitId: fromID, ToPitId: toID})
	} else {
		result, err = h.api.EnvDiff(ctx, &sdk.EnvDiffRequest{AppId: appID, EnvTypeId: envTypeID, FromPitId: fromID, ToPitId: toID})
	}
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	return h.formatter.FormatJSON(cmd.Writer, result)
}

func (h *PitHandler) Rollback(ctx context.Context, cmd *cli.Command) error {
	kind, appID, envTypeID, err := pitScope(cmd)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	pitID := cmd.String("pit-id")
	if pitID == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "pit-id is required")
	}
	var message *string
	if msg := strings.TrimSpace(cmd.String("message")); msg != "" {
		message = &msg
	}
	var result any
	if kind == "secret" {
		result, err = h.api.SecretRollback(ctx, &sdk.RollbackSecretsToPitRequest{AppId: appID, EnvTypeId: envTypeID, PitId: pitID, RollbackMessage: message})
	} else {
		result, err = h.api.EnvRollback(ctx, &sdk.RollbackToPitRequest{AppId: appID, EnvTypeId: envTypeID, PitId: pitID, RollbackMessage: message})
	}
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Rollback requested")
}

func pitScope(cmd *cli.Command) (kind, appID, envTypeID string, err error) {
	kind = strings.ToLower(strings.TrimSpace(cmd.String("kind")))
	if kind != "env" && kind != "secret" {
		return "", "", "", fmt.Errorf("kind must be env or secret")
	}
	appID = cmd.String("app-id")
	envTypeID = cmd.String("env-type-id")
	if appID == "" || envTypeID == "" {
		return "", "", "", fmt.Errorf("app-id and env-type-id are required")
	}
	return kind, appID, envTypeID, nil
}
