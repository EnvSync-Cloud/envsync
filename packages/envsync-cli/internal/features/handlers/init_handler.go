package handlers

import (
	"context"
	"errors"
	"os"

	inituc "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/init"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/spinner"
	"github.com/urfave/cli/v3"
)

type InitHandler struct {
	initUseCase inituc.InitUseCase
	formatter   *formatters.InitFormatter
}

func NewInitHandler(initUseCase inituc.InitUseCase, formatter *formatters.InitFormatter) *InitHandler {
	return &InitHandler{
		initUseCase: initUseCase,
		formatter:   formatter,
	}
}

func (h *InitHandler) Init(ctx context.Context, cmd *cli.Command) error {
	appID := cmd.String("app-id")
	envTypeID := cmd.String("env-type-id")
	jsonOut := cmd.Bool("json")
	if (jsonOut || !spinner.IsTerminal(os.Stdin)) && (appID == "" || envTypeID == "") {
		err := errors.New("app-id and env-type-id are required; provide --app-id and --env-type-id")
		if jsonOut {
			return h.formatter.FormatJSONError(cmd.Writer, err)
		}
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}

	result, err := h.initUseCase.ExecuteWithOptions(ctx, cmd.String("config"), appID, envTypeID)
	if err != nil {
		return h.formatUseCaseError(cmd, err)
	}

	if jsonOut {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}

	return h.formatter.FormatSuccess(cmd.Writer, "Configuration written to "+result.Path)
}

func (h *InitHandler) formatUseCaseError(cmd *cli.Command, err error) error {
	if cmd.Bool("json") {
		return h.formatter.FormatJSONError(cmd.Writer, err)
	}

	switch e := err.(type) {
	case *inituc.InitError:
		switch e.Code {
		case inituc.InitErrorCodeValidation:
			return h.formatter.FormatError(cmd.ErrWriter, "Validation error: "+e.Message)
		case inituc.InitErrorCodeFileSystem:
			return h.formatter.FormatError(cmd.ErrWriter, "File system error: "+e.Message)
		case inituc.InitErrorCodePermission:
			return h.formatter.FormatError(cmd.ErrWriter, "Permission error: "+e.Message)
		case inituc.InitErrorCodeAlreadyExists:
			return h.formatter.FormatError(cmd.ErrWriter, "Configuration already exists: "+e.Message)
		case inituc.InitErrorCodeNotFound:
			return h.formatter.FormatError(cmd.ErrWriter, "Not found error: "+e.Message)
		case inituc.InitErrorCodeServiceError:
			return h.formatter.FormatError(cmd.ErrWriter, "Service error: "+e.Message)
		case inituc.InitErrorCodeNetworkError:
			return h.formatter.FormatError(cmd.ErrWriter, "Network error: "+e.Message)
		case inituc.InitErrorCodeTUIError:
			return h.formatter.FormatError(cmd.ErrWriter, "TUI error: "+e.Message)
		case inituc.InitErrorCodeCancelled:
			return h.formatter.FormatError(cmd.ErrWriter, "Operation cancelled: "+e.Message)
		case inituc.InitErrorCodeTimeout:
			return h.formatter.FormatError(cmd.ErrWriter, "Operation timed out: "+e.Message)
		default:
			return h.formatter.FormatError(cmd.ErrWriter, "Service error: "+e.Message)
		}
	default:
		return h.formatter.FormatError(cmd.ErrWriter, "Unexpected error: "+err.Error())
	}
}
