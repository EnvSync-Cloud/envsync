package commands

import (
	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
)

func WebhookCommands(handler *handlers.WebhookHandler) *cli.Command {
	return &cli.Command{
		Name:    "webhook",
		Aliases: []string{"webhooks"},
		Usage:   "Test organization webhooks",
		Commands: []*cli.Command{
			{
				Name:   "test",
				Usage:  "Send a test webhook_triggered payload",
				Action: handler.Test,
				Flags:  []cli.Flag{&cli.StringFlag{Name: "id", Usage: "Webhook ID", Required: true}},
			},
		},
	}
}
