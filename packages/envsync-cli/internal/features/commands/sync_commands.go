package commands

import (
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
	"github.com/urfave/cli/v3"
)

func PullCommand(handler *handlers.SyncHandler) *cli.Command {
	return &cli.Command{
		Name:        "pull",
		Usage:       "Pull environment variables from the remote server",
		Description: "Use --output to write the pulled environment to a chosen file instead of .env. --force overwrites that file when it already exists and differs, without asking.",
		Action:      handler.Pull,
		Flags: []cli.Flag{
			&cli.StringFlag{
				Name:        "config",
				DefaultText: "envsyncrc.toml",
				Required:    false,
				Usage:       "Path to the configuration file",
				Value:       "envsyncrc.toml",
			},
			&cli.StringFlag{
				Name:  "env",
				Usage: "Environment name to pull instead of the one in the configuration file",
			},
			&cli.StringFlag{
				Name:  "output",
				Usage: "Write the pulled environment to this file instead of .env",
			},
			&cli.BoolFlag{
				Name:  "force",
				Usage: "Overwrite an existing output file without prompting",
			},
		},
	}
}

func PushCommand(handler *handlers.SyncHandler) *cli.Command {
	return &cli.Command{
		Name:   "push",
		Usage:  "Push environment variables to the remote server",
		Action: handler.Push,
		Flags: []cli.Flag{
			&cli.StringFlag{
				Name:        "config",
				DefaultText: "envsyncrc.toml",
				Required:    false,
				Usage:       "Path to the configuration file",
				Value:       "envsyncrc.toml",
			},
			&cli.StringFlag{
				Name:  "env",
				Usage: "Environment name to push instead of the one in the configuration file",
			},
		},
	}
}
