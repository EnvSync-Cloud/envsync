package commands

import (
	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
)

// AuthCommands returns all auth-related commands
func AuthCommands(handler *handlers.AuthHandler) *cli.Command {
	return &cli.Command{
		Name:  "auth",
		Usage: "Authentication and user management",
		Commands: []*cli.Command{
			LoginCommand(handler),
			LogoutCommand(handler),
			WhoamiCommand(handler),
			SwitchCommand(handler),
		},
	}
}

func LoginCommand(handler *handlers.AuthHandler) *cli.Command {
	return &cli.Command{
		Name:   "login",
		Usage:  "Authenticate with EnvSync Cloud",
		Action: handler.Login,
		Description: `Authenticate with EnvSync Cloud using device flow authentication.

This command will:
  1. Generate a device code and verification URL
  2. Open your browser to the verification page
  3. Wait for you to complete authentication
  4. Save the access token to your local configuration

Examples:
  envsync auth login
  envsync auth login --no-browser
  envsync auth login --no-wait --json`,
		Flags: []cli.Flag{
			&cli.BoolFlag{
				Name:  "no-browser",
				Usage: "Skip opening browser automatically",
				Value: false,
			},
			&cli.BoolFlag{
				Name:  "no-wait",
				Usage: "Print device code and exit (for CI/headless)",
				Value: false,
			},
		},
	}
}

func LogoutCommand(handler *handlers.AuthHandler) *cli.Command {
	return &cli.Command{
		Name:   "logout",
		Usage:  "Revoke the directory session and clear local credentials",
		Action: handler.Logout,
		Description: `Revoke the Atrium refresh token and session device, then clear the local DPoP key and config.

Local cleanup always runs. A missing OAuth session (API key only, or HTTP 400/401) still exits 0. Other server revoke failures are reported. Tokens are never printed.

Examples:
  envsync auth logout`,
	}
}

func SwitchCommand(handler *handlers.AuthHandler) *cli.Command {
	return &cli.Command{
		Name:   "switch",
		Usage:  "List organizations or select the active organization",
		Action: handler.Switch,
		Description: `List organizations from whoami memberships, or persist one as the active org.

The selected org is sent as X-EnvSync-Org-Id on subsequent bearer requests.

Examples:
  envsync auth switch --list
  envsync auth switch --org-id org_123`,
		Flags: []cli.Flag{
			&cli.BoolFlag{
				Name:  "list",
				Usage: "List organizations without changing the selection",
			},
			&cli.StringFlag{
				Name:  "org-id",
				Usage: "Organization ID to select",
			},
		},
	}
}

func WhoamiCommand(handler *handlers.AuthHandler) *cli.Command {
	return &cli.Command{
		Name:   "whoami",
		Usage:  "Display current user information and authentication status",
		Action: handler.Whoami,
		Description: `Display information about the currently authenticated user.

This command will show:
  - Current authentication status
  - User profile information (name, email, etc.)
  - Token configuration details
  - Session information

Examples:
  envsync auth whoami
  envsync auth whoami --json`,
		Flags: []cli.Flag{
			&cli.BoolFlag{
				Name:  "show-token",
				Usage: "Show the full access token (security risk - use with caution)",
				Value: false,
			},
		},
	}
}
