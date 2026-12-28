package commands

import (
	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
)

func TokenVaultCommands(handler *handlers.TokenVaultHandler) *cli.Command {
	return &cli.Command{
		Name:    "token-vault",
		Aliases: []string{"tv"},
		Usage:   "Administer Token Vault settings and access groups",
		Commands: []*cli.Command{
			{Name: "settings", Usage: "Show Token Vault flags for the current organization", Action: handler.Settings},
			{
				Name:   "enable",
				Usage:  "Enable or disable Token Vault for the organization",
				Action: handler.Enable,
				Flags:  []cli.Flag{&cli.BoolFlag{Name: "enabled", Usage: "Enable Token Vault", Required: true}},
			},
			{
				Name:  "access",
				Usage: "Manage Token Vault access groups",
				Commands: []*cli.Command{
					{
						Name:   "list",
						Usage:  "List access groups",
						Action: handler.ListAccess,
						Flags:  []cli.Flag{&cli.StringFlag{Name: "q", Usage: "Optional name or connector search"}},
					},
					{
						Name:   "get",
						Usage:  "Get an access group by name",
						Action: handler.GetAccess,
						Flags:  []cli.Flag{&cli.StringFlag{Name: "name", Usage: "Access group name", Required: true}},
					},
					{
						Name:   "create",
						Usage:  "Create an access group",
						Action: handler.CreateAccess,
						Flags: []cli.Flag{
							&cli.StringFlag{Name: "name", Usage: "Access group name", Required: true},
							&cli.BoolFlag{Name: "step-up", Usage: "Require step-up to inject"},
							&cli.StringFlag{Name: "app-id", Usage: "Optional project ID"},
							&cli.StringFlag{Name: "env-type-id", Usage: "Optional environment ID"},
						},
					},
					{
						Name:   "update",
						Usage:  "Update an access group",
						Action: handler.UpdateAccess,
						Flags: []cli.Flag{
							&cli.StringFlag{Name: "name", Usage: "Access group name", Required: true},
							&cli.BoolFlag{Name: "step-up", Usage: "Require step-up to inject"},
							&cli.StringFlag{Name: "app-id", Usage: "Optional project ID"},
							&cli.StringFlag{Name: "env-type-id", Usage: "Optional environment ID"},
						},
					},
					{
						Name:   "delete",
						Usage:  "Delete an access group",
						Action: handler.DeleteAccess,
						Flags:  []cli.Flag{&cli.StringFlag{Name: "name", Usage: "Access group name", Required: true}},
					},
					{
						Name:   "inject",
						Usage:  "Resolve headers and query for one host on an access group",
						Action: handler.Inject,
						Flags: []cli.Flag{
							&cli.StringFlag{Name: "name", Usage: "Access group name", Required: true},
							&cli.StringFlag{Name: "host", Usage: "Target host", Required: true},
							&cli.StringFlag{Name: "path", Usage: "Optional request path"},
						},
					},
					{
						Name:   "env",
						Usage:  "Resolve env vars and MCP connector material for an access group",
						Action: handler.ResolveEnv,
						Flags:  []cli.Flag{&cli.StringFlag{Name: "name", Usage: "Access group name", Required: true}},
					},
				},
			},
			{
				Name:  "integration",
				Usage: "Manage Token Vault access-group integrations",
				Commands: []*cli.Command{
					{
						Name:   "add",
						Usage:  "Add an access-group integration",
						Action: handler.AddIntegration,
						Flags: []cli.Flag{
							&cli.StringFlag{Name: "name", Usage: "Access group name", Required: true},
							&cli.StringFlag{Name: "kind", Usage: "api_key, header, oauth, or mcp", Required: true},
							&cli.StringFlag{Name: "host", Usage: "Target host"},
							&cli.StringFlag{Name: "secret", Usage: "Integration secret (printed never again from the API)"},
							&cli.StringFlag{Name: "header-name", Usage: "Header name for header/api_key kinds"},
							&cli.StringFlag{Name: "env-name", Usage: "Environment variable name"},
							&cli.StringFlag{Name: "mcp-url", Usage: "MCP server URL"},
						},
					},
					{
						Name:   "delete",
						Usage:  "Delete an access-group integration",
						Action: handler.DeleteIntegration,
						Flags: []cli.Flag{
							&cli.StringFlag{Name: "name", Usage: "Access group name", Required: true},
							&cli.StringFlag{Name: "id", Usage: "Integration ID", Required: true},
						},
					},
				},
			},
		},
	}
}
