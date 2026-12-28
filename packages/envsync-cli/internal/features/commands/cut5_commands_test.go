package commands

import (
	"testing"

	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
)

func TestTokenVaultCommandsOmitExec(t *testing.T) {
	cmd := TokenVaultCommands(handlers.NewTokenVaultHandler())
	if cmd.Name != "token-vault" {
		t.Fatalf("name = %s", cmd.Name)
	}
	walkCommands(cmd.Commands, func(c *cli.Command) {
		if c.Name == "exec" {
			t.Fatal("token-vault exec must not be registered")
		}
	})
}

func TestBrokerCommandIsRegistered(t *testing.T) {
	cmd := BrokerCommand()
	if cmd.Name != "broker" {
		t.Fatalf("name = %s", cmd.Name)
	}
	if cmd.Action == nil {
		t.Fatal("broker action missing")
	}
}

func TestCut5CommandNames(t *testing.T) {
	cases := []struct {
		name string
		cmd  *cli.Command
		want []string
	}{
		{"pit", PitCommands(handlers.NewPitHandler()), []string{"history", "diff", "rollback"}},
		{"mcp", McpCommands(handlers.NewMcpHandler()), []string{"agent-access", "agent-dcr"}},
		{"api-key", ApiKeyCommands(handlers.NewApiKeyHandler()), []string{"list", "create", "revoke"}},
		{"webhook", WebhookCommands(handlers.NewWebhookHandler()), []string{"test"}},
		{"access-group", AccessGroupCommands(handlers.NewAccessGroupHandler()), []string{"list", "get", "create", "update", "delete"}},
		{"identity", IdentityCommands(handlers.NewIdentityHandler()), []string{"list", "create", "rotate", "revoke"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := map[string]bool{}
			for _, child := range tc.cmd.Commands {
				got[child.Name] = true
			}
			for _, name := range tc.want {
				if !got[name] {
					t.Fatalf("missing %s on %s", name, tc.name)
				}
			}
		})
	}
}

func walkCommands(cmds []*cli.Command, visit func(*cli.Command)) {
	for _, cmd := range cmds {
		visit(cmd)
		walkCommands(cmd.Commands, visit)
	}
}
