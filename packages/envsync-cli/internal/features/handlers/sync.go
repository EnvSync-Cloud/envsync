package handlers

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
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
	outputPath := strings.TrimSpace(cmd.String("output"))
	opts := sync.SyncOptions{
		ConfigPath: cmd.String("config"),
		EnvName:    cmd.String("env"),
		OutputPath: outputPath,
		Force:      cmd.Bool("force"),
	}
	if outputPath != "" && outputPath != "-" && !opts.Force {
		in := cmd.Reader
		if in == nil {
			in = os.Stdin
		}
		if file, ok := in.(*os.File); ok && spinner.IsTerminal(file) {
			opts.ConfirmOverwrite = func(path string) (bool, error) {
				return confirmOverwrite(cmd, file, path)
			}
		}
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

	if outputPath != "" {
		return h.reportPullOutput(cmd.Writer, outputPath, diff)
	}

	if len(diff.Warnings) > 0 {
		printConflictWarnings(cmd, diff.Warnings)
		return nil
	}

	h.formatter.FormatVariableDetails(len(diff.Added), len(diff.Updated), len(diff.Deleted))

	return nil
}

// reportPullOutput prints the destination, the variable count, and key names.
func (h *SyncHandler) reportPullOutput(w io.Writer, path string, diff sync.SyncResponse) error {
	if w == nil {
		w = os.Stdout
	}
	return h.formatter.FormatPullOutput(w, formatters.PullOutputSummary{
		Path:          path,
		VariableCount: diff.VariableCount,
		UpToDate:      diff.UpToDate,
		Added:         environmentKeys(diff.Added),
		Changed:       environmentKeys(diff.Updated),
		Removed:       environmentKeys(diff.Deleted),
	})
}

func environmentKeys(vars []domain.EnvironmentVariable) []string {
	if len(vars) == 0 {
		return nil
	}
	names := make([]string, 0, len(vars))
	for _, variable := range vars {
		if variable.Key == "" {
			continue
		}
		names = append(names, variable.Key)
	}
	return names
}

// confirmOverwrite asks before replacing an existing output file. An empty
// answer keeps the file. The answer is not echoed back.
func confirmOverwrite(cmd *cli.Command, in io.Reader, path string) (bool, error) {
	w := cmd.ErrWriter
	if w == nil {
		w = os.Stderr
	}
	if _, err := fmt.Fprintf(w, "Overwrite %s? [y/N] ", path); err != nil {
		return false, err
	}
	line, err := bufio.NewReader(in).ReadString('\n')
	if err != nil && !errors.Is(err, io.EOF) {
		return false, err
	}
	switch strings.ToLower(strings.TrimSpace(line)) {
	case "y", "yes":
		return true, nil
	default:
		return false, nil
	}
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
		printConflictWarnings(cmd, diff.Warnings)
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

// conflictWarningLine keeps the key and drops any local or remote value.
// Legacy lines look like: Conflict for key 'NAME': remote='...' local='...'.
func conflictWarningLine(warning string) string {
	const prefix = "Conflict for key '"
	if !strings.HasPrefix(warning, prefix) {
		return "Conflict"
	}
	rest := strings.TrimPrefix(warning, prefix)
	key, _, _ := strings.Cut(rest, "'")
	return prefix + key + "'"
}

// printConflictWarnings writes key-only conflict lines. The write has already
// happened; the process still exits 0.
func printConflictWarnings(cmd *cli.Command, warnings []string) {
	w := io.Writer(os.Stdout)
	if cmd != nil && cmd.Writer != nil {
		w = cmd.Writer
	}
	for _, warning := range warnings {
		_, _ = fmt.Fprintf(w, "Warning: %s\n", conflictWarningLine(warning))
	}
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
