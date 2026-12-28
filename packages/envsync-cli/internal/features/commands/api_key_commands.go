package commands

import (
	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
)

func ApiKeyCommands(handler *handlers.ApiKeyHandler) *cli.Command {
	return &cli.Command{
		Name:    "api-key",
		Aliases: []string{"apikey"},
		Usage:   "Manage organization API keys",
		Commands: []*cli.Command{
			{Name: "list", Usage: "List API keys (metadata only)", Action: handler.List},
			{
				Name:   "create",
				Usage:  "Create an API key. The secret is printed once.",
				Action: handler.Create,
				Flags: []cli.Flag{
					&cli.StringFlag{Name: "name", Usage: "API key name", Required: true},
					&cli.StringFlag{Name: "description", Usage: "Optional description"},
				},
			},
			{
				Name:   "revoke",
				Usage:  "Revoke an API key",
				Action: handler.Revoke,
				Flags:  []cli.Flag{&cli.StringFlag{Name: "id", Usage: "API key ID", Required: true}},
			},
		},
	}
}
