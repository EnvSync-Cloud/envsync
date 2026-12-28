package commands

import (
	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
)

func AcmeCommands(handler *handlers.AcmeHandler) *cli.Command {
	return &cli.Command{
		Name:  "acme",
		Usage: "Manage Internal ACME EAB credentials and issued certificates",
		Commands: []*cli.Command{
			{
				Name:  "eab",
				Usage: "External Account Binding credentials",
				Commands: []*cli.Command{
					{Name: "list", Usage: "List ACME EAB key ids. HMAC secrets are never listed.", Action: handler.ListEab},
					{
						Name:   "create",
						Usage:  "Create ACME EAB credentials. hmac_key is printed once.",
						Action: handler.CreateEab,
					},
				},
			},
			{
				Name:  "cert",
				Usage: "Issued Internal ACME certificates",
				Commands: []*cli.Command{
					{Name: "list", Usage: "List issued ACME certificates and revocation status", Action: handler.ListCertificates},
					{
						Name:   "revoke",
						Usage:  "Revoke an issued ACME certificate",
						Action: handler.RevokeCertificate,
						Flags: []cli.Flag{
							&cli.StringFlag{Name: "id", Usage: "Certificate ID", Required: true},
							&cli.IntFlag{Name: "reason", Usage: "RFC 5280 CRL reason (0=unspecified)", Value: 0},
						},
					},
				},
			},
		},
	}
}
