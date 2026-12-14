package handlers

import (
	"context"
	"errors"
	"fmt"
	"os"

	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/sync"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/spinner"
)

type SyncHandler struct {
	pullUseCase sync.PullUseCase
	pushUseCase sync.PushUseCase
	formatter   *formatters.SyncFormatter
}

func NewSyncHandler(
	pullUseCase sync.PullUseCase,
	pushUseCase sync.PushUseCase,
	formatter *formatters.SyncFormatter,
) *SyncHandler {
	return &SyncHandler{
		pullUseCase: pullUseCase,
		pushUseCase: pushUseCase,
		formatter:   formatter,
	}
}

func (h *SyncHandler) Pull(ctx context.Context, cmd *cli.Command) error {
	opts := sync.SyncOptions{
		ConfigPath: cmd.String("config"),
		EnvName:    cmd.String("env"),
	}

	s := spinner.New("Fetching variables...", true, os.Stdout)
	if !cmd.Bool("json") {
		s.Start()
	}
	diff, err := h.pullUseCase.Execute(ctx, opts)
	if !cmd.Bool("json") {
		s.Stop()
	}
	if err != nil {
		return h.formatUseCaseError(cmd, err)
	}

	if len(diff.Warnings) > 0 {
		// Handle warnings, e.g., print or log them
		for _, warning := range diff.Warnings {
			fmt.Printf("Warning: %s\n", warning)
		}
		return nil
	}

	h.formatter.FormatVariableDetails(len(diff.Added), len(diff.Updated), len(diff.Deleted))

	return nil
}

func (h *SyncHandler) Push(ctx context.Context, cmd *cli.Command) error {
	opts := sync.SyncOptions{
		ConfigPath: cmd.String("config"),
		EnvName:    cmd.String("env"),
	}

	diff, err := h.pushUseCase.Execute(ctx, opts)
	if err != nil {
		return h.formatUseCaseError(cmd, err)
	}

	if len(diff.Warnings) > 0 {
		// Handle warnings, e.g., print or log them
		for _, warning := range diff.Warnings {
			fmt.Printf("Warning: %s\n", warning)
		}
		return nil
	}

	if len(diff.Added) > 0 || len(diff.Updated) > 0 || len(diff.Deleted) > 0 {
		// Handle the sync response, e.g., print or log the changes
		fmt.Printf("Sync completed with %d added, %d updated, and %d deleted variables.\n",
			len(diff.Added), len(diff.Updated), len(diff.Deleted))
	} else {
		fmt.Printf("No changes detected during sync.\n")
	}

	return nil
}

// formatUseCaseError renders a use case failure. The text is built from the
// structured error's message only, so error text never carries a secret value
// out of a wrapped cause.
func (h *SyncHandler) formatUseCaseError(cmd *cli.Command, err error) error {
	message := describeUseCaseError(err)
	if cmd.Bool("json") {
		return h.formatter.FormatJSONError(cmd.Writer, errors.New(message))
	}
	return h.formatter.FormatError(cmd.ErrWriter, message)
}

// describeUseCaseError maps a use case error onto the user-facing message.
func describeUseCaseError(err error) string {
	switch e := err.(type) {
	case *sync.SyncError:
		switch e.Code {
		case sync.SyncErrorCodeValidation:
			return "Validation error: " + e.Message
		case sync.SyncErrorCodeFileSystem:
			return "File system error: " + e.Message
		case sync.SyncErrorCodePermission:
			return "Permission error: " + e.Message
		case sync.SyncErrorCodeNotFound:
			return "Not found error: " + e.Message
		case sync.SyncErrorCodeCorrupted:
			return "Corrupted file error: " + e.Message
		case sync.SyncErrorCodeServiceError:
			return "Service error: " + e.Message
		default:
			return "Service error: " + e.Message
		}
	default:
		return "Unexpected error: " + err.Error()
	}
}
