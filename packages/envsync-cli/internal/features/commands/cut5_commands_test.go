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
	var access, integration *cli.Command
	for _, child := range cmd.Commands {
		if child.Name == "access" {
			access = child
		}
		if child.Name == "integration" {
			integration = child
		}
	}
	if access == nil || integration == nil {
		t.Fatal("access and integration commands required")
	}
	gotAccess := map[string]bool{}
	for _, child := range access.Commands {
		gotAccess[child.Name] = true
	}
	for _, name := range []string{"list", "get", "create", "update", "delete", "inject", "env"} {
		if !gotAccess[name] {
			t.Fatalf("missing access %s", name)
		}
	}
	gotInt := map[string]bool{}
	for _, child := range integration.Commands {
		gotInt[child.Name] = true
	}
	if !gotInt["add"] || !gotInt["delete"] {
		t.Fatalf("integration commands = %v", gotInt)
	}
}

func TestAcmeCommandsWireEabAndCert(t *testing.T) {
	cmd := AcmeCommands(handlers.NewAcmeHandler())
	if cmd.Name != "acme" {
		t.Fatalf("name = %s", cmd.Name)
	}
	var eab, cert *cli.Command
	for _, child := range cmd.Commands {
		if child.Name == "eab" {
			eab = child
		}
		if child.Name == "cert" {
			cert = child
		}
	}
	if eab == nil || cert == nil {
		t.Fatal("eab and cert commands required")
	}
	gotEab := map[string]bool{}
	for _, child := range eab.Commands {
		gotEab[child.Name] = true
	}
	for _, name := range []string{"list", "create"} {
		if !gotEab[name] {
			t.Fatalf("missing eab %s", name)
		}
	}
	gotCert := map[string]bool{}
	for _, child := range cert.Commands {
		gotCert[child.Name] = true
	}
	for _, name := range []string{"list", "revoke"} {
		if !gotCert[name] {
			t.Fatalf("missing cert %s", name)
		}
	}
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
		{"mcp", McpCommands(handlers.NewMcpHandler()), []string{"agent-access", "agent-dcr", "change-requests"}},
		{"acme", AcmeCommands(handlers.NewAcmeHandler()), []string{"eab", "cert"}},
		{"api-key", ApiKeyCommands(handlers.NewApiKeyHandler()), []string{"list", "create", "revoke"}},
		{"webhook", WebhookCommands(handlers.NewWebhookHandler()), []string{"test"}},
		{"access-group", AccessGroupCommands(handlers.NewAccessGroupHandler()), []string{"list", "get", "create", "update", "delete"}},
		{"identity", IdentityCommands(handlers.NewIdentityHandler()), []string{"list", "create", "rotate", "revoke"}},
		{"model", ModelCommands(handlers.NewModelHandler()), []string{"list", "up"}},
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
