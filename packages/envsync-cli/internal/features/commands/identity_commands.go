package commands

import (
	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
)

func IdentityCommands(handler *handlers.IdentityHandler) *cli.Command {
	return &cli.Command{
		Name:  "identity",
		Usage: "Manage machine identities for Token Vault",
		Commands: []*cli.Command{
			{Name: "list", Usage: "List machine identities (metadata only)", Action: handler.List},
			{
				Name:   "create",
				Usage:  "Create a machine identity. The token is printed once.",
				Action: handler.Create,
				Flags: []cli.Flag{
					&cli.StringFlag{Name: "name", Usage: "Identity name", Required: true},
					&cli.StringFlag{Name: "kind", Usage: "agent or ci", Required: true},
					&cli.StringFlag{Name: "device-key-file", Usage: "Path to the device public key", Required: true},
					&cli.IntFlag{Name: "lifetime-seconds", Usage: "Optional token lifetime in seconds"},
				},
			},
			{
				Name:   "rotate",
				Usage:  "Rotate a machine identity token. The new token is printed once.",
				Action: handler.Rotate,
				Flags:  []cli.Flag{&cli.StringFlag{Name: "id", Usage: "Identity ID", Required: true}},
			},
			{
				Name:   "revoke",
				Usage:  "Revoke a machine identity",
				Action: handler.Revoke,
				Flags:  []cli.Flag{&cli.StringFlag{Name: "id", Usage: "Identity ID", Required: true}},
			},
		},
	}
}
