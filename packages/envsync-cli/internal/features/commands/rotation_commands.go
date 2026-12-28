package commands

import (
	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
)

func RotationCommands(handler *handlers.RotationHandler) *cli.Command {
	return &cli.Command{
		Name:  "rotation",
		Usage: "Manage secret rotation policies",
		Commands: []*cli.Command{
			rotationListCommand(handler),
			rotationGetCommand(handler),
			rotationCreateCommand(handler),
			rotationUpdateCommand(handler),
			rotationDeleteCommand(handler),
			rotationTriggerCommand(handler),
			rotationStatesCommand(handler),
			rotationRevokeExpiredCommand(handler),
		},
	}
}

func rotationListCommand(handler *handlers.RotationHandler) *cli.Command {
	return &cli.Command{
		Name:   "list",
		Usage:  "List all rotation policies",
		Action: handler.List,
	}
}

func rotationGetCommand(handler *handlers.RotationHandler) *cli.Command {
	return &cli.Command{
		Name:   "get",
		Usage:  "Get a rotation policy by ID",
		Action: handler.Get,
		Flags: []cli.Flag{
			&cli.StringFlag{
				Name:  "id",
				Usage: "Rotation policy ID",
			},
		},
	}
}

func rotationCreateCommand(handler *handlers.RotationHandler) *cli.Command {
	return &cli.Command{
		Name:   "create",
		Usage:  "Create a rotation policy",
		Action: handler.Create,
		Flags: []cli.Flag{
			&cli.StringFlag{Name: "app-id", Usage: "Application ID", Required: true},
			&cli.StringFlag{Name: "env-type-id", Usage: "Environment type ID", Required: true},
			&cli.StringFlag{Name: "variable-key", Usage: "Secret or variable key to rotate", Required: true},
			&cli.StringFlag{Name: "engine", Usage: "postgres, mysql, mongodb, or aws-iam", Required: true},
			&cli.StringFlag{Name: "schedule-cron", Usage: "Cron schedule", Required: true},
			&cli.IntFlag{Name: "dual-window-minutes", Usage: "Dual-credential window in minutes"},
			&cli.BoolFlag{Name: "enabled", Usage: "Enable the policy", Value: true},
			&cli.StringFlag{Name: "connection-config", Usage: "Engine connection JSON"},
		},
	}
}

func rotationUpdateCommand(handler *handlers.RotationHandler) *cli.Command {
	return &cli.Command{
		Name:   "update",
		Usage:  "Update a rotation policy",
		Action: handler.Update,
		Flags: []cli.Flag{
			&cli.StringFlag{Name: "id", Usage: "Rotation policy ID", Required: true},
			&cli.StringFlag{Name: "schedule-cron", Usage: "Cron schedule"},
			&cli.IntFlag{Name: "dual-window-minutes", Usage: "Dual-credential window in minutes"},
			&cli.BoolFlag{Name: "enabled", Usage: "Enable or disable the policy"},
			&cli.StringFlag{Name: "connection-config", Usage: "Engine connection JSON"},
		},
	}
}

func rotationDeleteCommand(handler *handlers.RotationHandler) *cli.Command {
	return &cli.Command{
		Name:   "delete",
		Usage:  "Delete a rotation policy",
		Action: handler.Delete,
		Flags: []cli.Flag{
			&cli.StringFlag{Name: "id", Usage: "Rotation policy ID", Required: true},
		},
	}
}

func rotationTriggerCommand(handler *handlers.RotationHandler) *cli.Command {
	return &cli.Command{
		Name:   "trigger",
		Usage:  "Manually trigger a secret rotation",
		Action: handler.Trigger,
		Flags: []cli.Flag{
			&cli.StringFlag{
				Name:  "id",
				Usage: "Rotation policy ID (required)",
			},
		},
	}
}

func rotationStatesCommand(handler *handlers.RotationHandler) *cli.Command {
	return &cli.Command{
		Name:   "states",
		Usage:  "Get rotation state history for a policy",
		Action: handler.States,
		Flags: []cli.Flag{
			&cli.StringFlag{
				Name:  "id",
				Usage: "Rotation policy ID (required)",
			},
		},
	}
}

func rotationRevokeExpiredCommand(handler *handlers.RotationHandler) *cli.Command {
	return &cli.Command{
		Name:   "revoke-expired",
		Usage:  "Revoke expired credentials across all rotation policies",
		Action: handler.RevokeExpired,
	}
}
