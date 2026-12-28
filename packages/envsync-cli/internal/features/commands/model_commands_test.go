package commands

import (
	"testing"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/modelproxy"
)

func TestModelCommands(t *testing.T) {
	cmd := ModelCommands(handlers.NewModelHandler())
	if cmd.Name != "model" {
		t.Fatalf("name = %s", cmd.Name)
	}
	got := map[string]bool{}
	for _, child := range cmd.Commands {
		got[child.Name] = true
		if child.Name != "up" {
			continue
		}
		if child.Action == nil {
			t.Fatal("up action missing")
		}
		flags := map[string]bool{}
		for _, flag := range child.Flags {
			flags[flag.Names()[0]] = true
		}
		for _, name := range []string{"proxy", "provider", "no-trust", "skip-keychain"} {
			if !flags[name] {
				t.Fatalf("missing flag %s", name)
			}
		}
	}
	if !got["list"] || !got["up"] {
		t.Fatalf("commands = %v", got)
	}
	if modelproxy.DefaultBindURL != "https://localhost:14447" {
		t.Fatalf("default = %s", modelproxy.DefaultBindURL)
	}
}
