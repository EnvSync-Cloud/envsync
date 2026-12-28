package commands

import (
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
	"github.com/urfave/cli/v3"
)

func EnvironmentCommands(handlers *handlers.EnvironmentHandler) *cli.Command {
	return &cli.Command{
		Name:    "environment",
		Aliases: []string{"env"},
		Usage:   "Manage environments for applications",
		Commands: []*cli.Command{
			SwitchEnvironmentCommand(handlers),
			GetAllEnvironmentsCommand(handlers),
			CreateEnvironmentCommand(handlers),
			UpdateEnvironmentCommand(handlers),
			DeleteEnvironmentCommand(handlers),
		},
	}
}

func SwitchEnvironmentCommand(handlers *handlers.EnvironmentHandler) *cli.Command {
	return &cli.Command{
		Name:    "switch",
		Aliases: []string{"sw"},
		Usage:   "Switch to a different environment",
		Action:  handlers.SwitchEnvironment,
		Flags: []cli.Flag{
			&cli.StringFlag{
				Name:     "env-id",
				Usage:    "ID of the environment to switch to",
				Required: false,
			},
		},
	}
}

func GetAllEnvironmentsCommand(handlers *handlers.EnvironmentHandler) *cli.Command {
	return &cli.Command{
		Name:    "list",
		Aliases: []string{"ls"},
		Usage:   "List all environments for an application",
		Action:  handlers.GetAllEnvironments,
		Flags: []cli.Flag{
			&cli.StringFlag{
				Name:  "app-id",
				Usage: "ID of the application to list environments for (defaults to app_name or app_id in ./envsyncrc.toml)",
			},
		},
	}
}

func CreateEnvironmentCommand(handlers *handlers.EnvironmentHandler) *cli.Command {
	return &cli.Command{
		Name:    "create",
		Aliases: []string{"new"},
		Usage:   "Create an environment for an application",
		Action:  handlers.CreateEnvironment,
		Flags: []cli.Flag{
			&cli.StringFlag{Name: "name", Usage: "Environment name", Required: true},
			&cli.StringFlag{Name: "app-id", Usage: "Application ID", Required: true},
			&cli.StringFlag{Name: "color", Usage: "Optional color"},
			&cli.BoolFlag{Name: "default", Usage: "Mark as the default environment"},
			&cli.BoolFlag{Name: "protected", Usage: "Require change requests for writes"},
		},
	}
}

func UpdateEnvironmentCommand(handlers *handlers.EnvironmentHandler) *cli.Command {
	return &cli.Command{
		Name:   "update",
		Usage:  "Update an environment name and flags",
		Action: handlers.UpdateEnvironment,
		Flags: []cli.Flag{
			&cli.StringFlag{Name: "id", Usage: "Environment ID", Required: true},
			&cli.StringFlag{Name: "name", Usage: "Environment name", Required: true},
			&cli.StringFlag{Name: "color", Usage: "Optional color"},
			&cli.BoolFlag{Name: "default", Usage: "Mark as the default environment"},
			&cli.BoolFlag{Name: "protected", Usage: "Require change requests for writes"},
		},
	}
}

func DeleteEnvironmentCommand(handlers *handlers.EnvironmentHandler) *cli.Command {
	return &cli.Command{
		Name:    "delete",
		Aliases: []string{"del"},
		Usage:   "Delete an environment",
		Action:  handlers.DeleteEnvironment,
		Flags: []cli.Flag{
			&cli.StringFlag{
				Name:     "id",
				Usage:    "ID of the environment to delete",
				Required: true,
			},
		},
	}
}
