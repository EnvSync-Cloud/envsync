package handlers

import (
	"context"

	"github.com/urfave/cli/v3"

	sdk "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
)

type webhookAPI interface {
	Test(ctx context.Context, id string) (*sdk.TestWebhookResponse, error)
}

type liveWebhookAPI struct{}

func (liveWebhookAPI) Test(ctx context.Context, id string) (*sdk.TestWebhookResponse, error) {
	return repository.GetManagementClient().Webhooks.TestWebhook(ctx, id)
}

type WebhookHandler struct {
	api       webhookAPI
	formatter *formatters.BaseFormatter
}

func NewWebhookHandler() *WebhookHandler {
	return &WebhookHandler{api: liveWebhookAPI{}, formatter: formatters.NewBaseFormatter()}
}

func (h *WebhookHandler) Test(ctx context.Context, cmd *cli.Command) error {
	id := cmd.String("id")
	if id == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "id is required")
	}
	result, err := h.api.Test(ctx, id)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Webhook test sent: "+id)
}
