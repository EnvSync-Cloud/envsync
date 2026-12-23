package handlers

import (
	"context"
	"errors"
	"fmt"

	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/onboard"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
)

type OnboardHandler struct {
	useCase   onboard.UseCase
	formatter *formatters.OnboardFormatter
}

func NewOnboardHandler(useCase onboard.UseCase, formatter *formatters.OnboardFormatter) *OnboardHandler {
	return &OnboardHandler{useCase: useCase, formatter: formatter}
}

func (h *OnboardHandler) Onboard(ctx context.Context, cmd *cli.Command) error {
	jsonOutput := cmd.Bool("json") || cmd.Bool("no-wait")
	response, err := h.useCase.Execute(ctx, onboard.Options{
		Email:     cmd.String("email"),
		NoBrowser: cmd.Bool("no-browser"),
		NoWait:    cmd.Bool("no-wait"),
		Force:     cmd.Bool("force"),
		JSON:      jsonOutput,
		Timeout:   int(cmd.Duration("timeout").Seconds()),
	})
	if err != nil {
		return h.formatError(cmd, jsonOutput, err)
	}
	if jsonOutput {
		return h.formatter.FormatJSON(cmd.Writer, response)
	}
	return h.formatHumanSuccess(cmd, response)
}

func (h *OnboardHandler) Complete(ctx context.Context, cmd *cli.Command) error {
	jsonOutput := cmd.Bool("json")
	response, err := h.useCase.Complete(ctx, onboard.CompleteOptions{
		SessionID:  cmd.String("session-id"),
		PollSecret: cmd.String("poll-secret"),
		DeviceCode: cmd.String("device-code"),
		ClientID:   cmd.String("client-id"),
		TokenURL:   cmd.String("token-url"),
		UserCode:   cmd.String("user-code"),
		JSON:       jsonOutput,
		Timeout:    int(cmd.Duration("timeout").Seconds()),
	})
	if err != nil {
		return h.formatError(cmd, jsonOutput, err)
	}
	if jsonOutput {
		return h.formatter.FormatJSON(cmd.Writer, response)
	}
	return h.formatHumanSuccess(cmd, response)
}

func (h *OnboardHandler) formatHumanSuccess(cmd *cli.Command, response *onboard.Response) error {
	if err := h.formatter.FormatSuccess(cmd.Writer, response.Message); err != nil {
		return err
	}
	if response.MCP == nil || response.MCP.URL == "" {
		return nil
	}
	_, err := fmt.Fprintf(
		cmd.Writer,
		"\nAdd EnvSync MCP with this URL only. First tool call runs OAuth:\n%s\n",
		response.MCP.URL,
	)
	return err
}

func (h *OnboardHandler) formatError(cmd *cli.Command, jsonOutput bool, err error) error {
	message := err.Error()
	exit := onboard.ExitFail
	var onboardErr *onboard.Error
	if errors.As(err, &onboardErr) {
		message = onboardErr.Message
		exit = onboardErr.ExitCode
	}
	if jsonOutput {
		if werr := h.formatter.FormatJSON(cmd.Writer, map[string]any{
			"error":     message,
			"exit_code": exit,
		}); werr != nil {
			return werr
		}
		return formatters.NewRenderedExit(message, exit)
	}
	return h.formatter.FormatErrorExit(cmd.ErrWriter, message, exit)
}
