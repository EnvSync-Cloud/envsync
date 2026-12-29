package commands

import (
	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/modelproxy"
)

func ModelCommands(handler *handlers.ModelHandler) *cli.Command {
	return &cli.Command{
		Name:  "model",
		Usage: "List Model Proxy providers and run a local HTTPS proxy",
		Commands: []*cli.Command{
			{
				Name:   "list",
				Usage:  "List configured Model Proxy providers and models",
				Action: handler.List,
			},
			{
				Name:   "up",
				Usage:  "Run a local HTTPS Model API Proxy trusted by the OS keychain",
				Action: handler.Up,
				Flags: []cli.Flag{
					&cli.StringFlag{
						Name:  "proxy",
						Usage: "Local HTTPS bind URL (https://localhost:<port> or https://127.0.0.1:<port>)",
						Value: modelproxy.DefaultBindURL,
					},
					&cli.StringFlag{
						Name:     "provider",
						Usage:    "Model Proxy provider name or ID",
						Required: true,
					},
					&cli.BoolFlag{
						Name:  "no-trust",
						Usage: "Do not install the local CA in the OS keychain",
					},
					&cli.BoolFlag{
						Name:  "skip-keychain",
						Usage: "Alias of --no-trust for CI and headless environments",
					},
				},
			},
		},
	}
}
