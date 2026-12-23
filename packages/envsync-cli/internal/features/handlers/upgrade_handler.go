package handlers

import (
	"context"

	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/upgrade"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

type UpgradeHandler struct {
	useCase        upgrade.UseCase
	formatter      *formatters.UpgradeFormatter
	currentVersion func() string
}

func NewUpgradeHandler(useCase upgrade.UseCase, formatter *formatters.UpgradeFormatter) *UpgradeHandler {
	return NewUpgradeHandlerWithVersion(useCase, formatter, telemetry.Version)
}

func NewUpgradeHandlerWithVersion(useCase upgrade.UseCase, formatter *formatters.UpgradeFormatter, currentVersion func() string) *UpgradeHandler {
	if currentVersion == nil {
		currentVersion = telemetry.Version
	}
	return &UpgradeHandler{
		useCase:        useCase,
		formatter:      formatter,
		currentVersion: currentVersion,
	}
}

func (h *UpgradeHandler) Upgrade(ctx context.Context, cmd *cli.Command) error {
	jsonOut := cmd.Bool("json")
	current := "dev"
	if h.currentVersion != nil {
		current = h.currentVersion()
	}
	result, err := h.useCase.Execute(ctx, upgrade.Options{
		CurrentVersion: current,
		TargetVersion:  cmd.String("version"),
		Check:          cmd.Bool("check"),
		Force:          cmd.Bool("force"),
	})
	if err != nil {
		if jsonOut {
			return h.formatter.FormatJSONError(cmd.Writer, err)
		}
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if jsonOut {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	return h.formatter.FormatMessage(cmd.Writer, result.Message)
}
