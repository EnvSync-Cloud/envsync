package commands

import (
	"context"
	"fmt"
	"strings"

	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/broker"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/config"
)

func BrokerCommand() *cli.Command {
	return &cli.Command{
		Name:  "broker",
		Usage: "Run a command with secrets from an access tree",
		Description: `Examples:
  envsync broker --access research-tooling run -- claude
  envsync broker --access local-dev --proxy localhost:13337 run -- claude`,
		Flags: []cli.Flag{
			&cli.StringFlag{
				Name:     "access",
				Usage:    "Access tree name",
				Required: true,
			},
			&cli.StringFlag{
				Name:  "proxy",
				Usage: "Listen address for the local HTTP proxy. Other local apps can use it",
			},
		},
		Action: brokerRun,
	}
}

func brokerRun(ctx context.Context, cmd *cli.Command) error {
	argv := make([]string, 0, cmd.Args().Len())
	for i := 0; i < cmd.Args().Len(); i++ {
		argv = append(argv, cmd.Args().Get(i))
	}
	if len(argv) == 0 || argv[0] != "run" {
		return fmt.Errorf("usage: envsync broker --access NAME [--proxy host:port] run -- command")
	}
	argv = argv[1:]
	if len(argv) > 0 && argv[0] == "--" {
		argv = argv[1:]
	}
	cfg := config.New()
	return (&broker.Session{
		Access:    strings.TrimSpace(cmd.String("access")),
		ProxyAddr: strings.TrimSpace(cmd.String("proxy")),
		Argv:      argv,
		BaseURL:   cfg.BackendURL,
		Token:     cfg.AuthConfig.AccessToken,
		Stdout:    cmd.Writer,
		Stderr:    cmd.ErrWriter,
	}).Start(ctx)
}
