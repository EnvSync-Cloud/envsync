package commands

import (
	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
)

func AccessGroupCommands(handler *handlers.AccessGroupHandler) *cli.Command {
	return &cli.Command{
		Name:    "access-group",
		Aliases: []string{"ag"},
		Usage:   "Manage machine-vault Access Groups",
		Commands: []*cli.Command{
			{Name: "list", Usage: "List Access Groups", Action: handler.List},
			{
				Name:   "get",
				Usage:  "Get an Access Group by name",
				Action: handler.Get,
				Flags:  []cli.Flag{&cli.StringFlag{Name: "name", Usage: "Access Group name", Required: true}},
			},
			{
				Name:   "create",
				Usage:  "Create an Access Group",
				Action: handler.Create,
				Flags: []cli.Flag{
					&cli.StringFlag{Name: "name", Usage: "Access Group name", Required: true},
					&cli.BoolFlag{Name: "step-up", Usage: "Require step-up to inject"},
					&cli.StringFlag{Name: "app-id", Usage: "Optional project ID"},
					&cli.StringFlag{Name: "env-type-id", Usage: "Optional environment ID"},
				},
			},
			{
				Name:   "update",
				Usage:  "Update an Access Group, including step_up_required",
				Action: handler.Update,
				Flags: []cli.Flag{
					&cli.StringFlag{Name: "name", Usage: "Access Group name", Required: true},
					&cli.BoolFlag{Name: "step-up", Usage: "Require step-up to inject"},
					&cli.StringFlag{Name: "app-id", Usage: "Optional project ID"},
					&cli.StringFlag{Name: "env-type-id", Usage: "Optional environment ID"},
				},
			},
			{
				Name:   "delete",
				Usage:  "Delete an Access Group",
				Action: handler.Delete,
				Flags:  []cli.Flag{&cli.StringFlag{Name: "name", Usage: "Access Group name", Required: true}},
			},
		},
	}
}
