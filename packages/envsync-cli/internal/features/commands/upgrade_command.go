package commands

import (
	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
)

func UpgradeCommand(handler *handlers.UpgradeHandler) *cli.Command {
	return &cli.Command{
		Name:  "upgrade",
		Usage: "Upgrade the EnvSync CLI in place",
		Description: `Download a GitHub release of the EnvSync CLI and replace this binary.

The newest published release is used by default, including prerelease (rc) tags.
Drafts are skipped.

Examples:
  envsync upgrade
  envsync upgrade --check
  envsync upgrade --version v0.27.0-rc.97
  envsync upgrade --force
  envsync upgrade --json`,
		Action: handler.Upgrade,
		Flags: []cli.Flag{
			&cli.StringFlag{
				Name:  "version",
				Usage: "Upgrade to this release tag (with or without a leading v)",
			},
			&cli.BoolFlag{
				Name:  "check",
				Usage: "Print current and latest versions without replacing the binary",
			},
			&cli.BoolFlag{
				Name:  "force",
				Usage: "Reinstall even if this binary is already on the target version",
			},
		},
	}
}
