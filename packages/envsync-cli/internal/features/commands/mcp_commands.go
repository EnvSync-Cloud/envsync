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
			{
				Name:  "change-requests",
				Usage: "List or approve agent-authored secret change requests",
				Commands: []*cli.Command{
					{Name: "list", Usage: "List agent secret change requests. Proposed values are omitted.", Action: handler.ListChangeRequests},
					{
						Name:   "approve",
						Usage:  "Approve an agent secret change. --value is required when the change has no stored proposal.",
						Action: handler.ApproveChangeRequest,
						Flags: []cli.Flag{
							&cli.StringFlag{Name: "id", Usage: "Change request ID", Required: true},
							&cli.StringFlag{Name: "value", Usage: "Secret value when the change has no stored proposal"},
						},
					},
				},
			},
		},
	}
}
