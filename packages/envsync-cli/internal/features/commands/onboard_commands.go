package commands

import (
	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
)

func OnboardCommand(handler *handlers.OnboardHandler) *cli.Command {
	return &cli.Command{
		Name:  "onboard",
		Usage: "Sign up or sign in via the browser, then finish CLI device login",
		Description: `Open EnvSync hosted onboarding and wait until the browser
finishes email OTP, organization creation, dashboard sign-in, and CLI
device approval.

The browser URL and pairing code are printed on stderr immediately,
including with --json, so the wait is not a silent hang. stdout stays
reserved for the final JSON payload. Use --no-wait --json to print
session JSON and exit, then envsync onboard complete.

This command does not print access tokens. CLI credentials are stored
the same way as 'envsync auth login'. MCP is not given a token.

Examples:
  envsync onboard
  envsync onboard --email you@company.com
  envsync onboard --no-browser --json
  envsync onboard --no-wait --json`,
		Action: handler.Onboard,
		Flags: []cli.Flag{
			&cli.StringFlag{
				Name:  "email",
				Usage: "Prefill email on /onboard (hint only; the browser confirms it)",
			},
			&cli.BoolFlag{
				Name:  "no-browser",
				Usage: "Print the onboarding URL and do not open a browser",
			},
			&cli.BoolFlag{
				Name:  "no-wait",
				Usage: "Print session URLs as JSON and exit. Complete later with envsync onboard complete",
			},
			&cli.DurationFlag{
				Name:  "timeout",
				Usage: "Give up waiting for the browser",
			},
			&cli.BoolFlag{
				Name:  "force",
				Usage: "Start a new onboard session even if envsync auth whoami already succeeds",
			},
		},
		Commands: []*cli.Command{
			{
				Name:   "complete",
				Usage:  "Finish a --no-wait onboard session (poll + device token)",
				Action: handler.Complete,
				Flags: []cli.Flag{
					&cli.StringFlag{
						Name:     "session-id",
						Usage:    "Session id from envsync onboard --no-wait --json",
						Required: true,
					},
					&cli.StringFlag{
						Name:     "poll-secret",
						Usage:    "Poll secret from envsync onboard --no-wait --json",
						Required: true,
					},
					&cli.DurationFlag{
						Name:  "timeout",
						Usage: "Give up waiting for the browser",
					},
					&cli.StringFlag{
						Name:  "device-code",
						Usage: "Device code from envsync onboard --no-wait --json",
					},
					&cli.StringFlag{
						Name:  "client-id",
						Usage: "CLI client id from envsync onboard --no-wait --json",
					},
					&cli.StringFlag{
						Name:  "token-url",
						Usage: "Token URL from envsync onboard --no-wait --json",
					},
					&cli.StringFlag{
						Name:  "user-code",
						Usage: "Pairing code from envsync onboard --no-wait --json",
					},
				},
			},
		},
	}
}
