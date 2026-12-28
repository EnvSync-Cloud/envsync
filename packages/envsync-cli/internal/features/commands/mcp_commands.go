package commands

import (
	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
)

func McpCommands(handler *handlers.McpHandler) *cli.Command {
	return &cli.Command{
		Name:  "mcp",
		Usage: "Manage MCP agent access and dynamic client registration",
		Commands: []*cli.Command{
			{
				Name:  "agent-access",
				Usage: "List, approve, or revoke MCP agent clients",
				Commands: []*cli.Command{
					{Name: "list", Usage: "List MCP agent access rows", Action: handler.ListAgentAccess},
					{
						Name:   "approve",
						Usage:  "Approve a pending MCP agent client",
						Action: handler.ApproveAgentAccess,
						Flags:  []cli.Flag{&cli.StringFlag{Name: "id", Usage: "Access row ID", Required: true}},
					},
					{
						Name:   "revoke",
						Usage:  "Revoke an MCP agent client",
						Action: handler.RevokeAgentAccess,
						Flags:  []cli.Flag{&cli.StringFlag{Name: "id", Usage: "Access row ID", Required: true}},
					},
				},
			},
			{
				Name:  "agent-dcr",
				Usage: "Read or update MCP dynamic client registration",
				Commands: []*cli.Command{
					{Name: "get", Usage: "Show DCR status", Action: handler.GetAgentDcr},
					{
						Name:   "update",
						Usage:  "Enable or disable DCR",
						Action: handler.UpdateAgentDcr,
						Flags:  []cli.Flag{&cli.BoolFlag{Name: "enabled", Usage: "Enable DCR", Required: true}},
					},
				},
			},
		},
	}
}
