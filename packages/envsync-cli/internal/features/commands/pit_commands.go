package commands

import (
	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
)

func PitCommands(handler *handlers.PitHandler) *cli.Command {
	return &cli.Command{
		Name:  "pit",
		Usage: "Point-in-time history, diff, and rollback for variables and secrets",
		Commands: []*cli.Command{
			{
				Name:   "history",
				Usage:  "List PIT history",
				Action: handler.History,
				Flags:  pitScopeFlags(),
			},
			{
				Name:   "diff",
				Usage:  "Diff two PIT snapshots",
				Action: handler.Diff,
				Flags: append(pitScopeFlags(),
					&cli.StringFlag{Name: "from", Usage: "From PIT ID", Required: true},
					&cli.StringFlag{Name: "to", Usage: "To PIT ID", Required: true},
				),
			},
			{
				Name:   "rollback",
				Usage:  "Rollback to a PIT snapshot (respects protected-environment gating)",
				Action: handler.Rollback,
				Flags: append(pitScopeFlags(),
					&cli.StringFlag{Name: "pit-id", Usage: "PIT ID to restore", Required: true},
					&cli.StringFlag{Name: "message", Usage: "Optional rollback message"},
				),
			},
		},
	}
}

func pitScopeFlags() []cli.Flag {
	return []cli.Flag{
		&cli.StringFlag{Name: "kind", Usage: "env or secret", Required: true},
		&cli.StringFlag{Name: "app-id", Usage: "Application ID", Required: true},
		&cli.StringFlag{Name: "env-type-id", Usage: "Environment type ID", Required: true},
	}
}
