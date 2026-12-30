package handlers_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/commands"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/sync"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
)

// fakeSyncClient is a fake client for the sync use cases. It records the
// options of every call and returns canned results.
type fakeSyncClient struct {
	got      []sync.SyncOptions
	response sync.SyncResponse
	err      error
}

var (
	_ sync.PullUseCase = (*fakeSyncClient)(nil)
	_ sync.PushUseCase = (*fakeSyncClient)(nil)
)

func (f *fakeSyncClient) Execute(_ context.Context, opts sync.SyncOptions) (sync.SyncResponse, error) {
	f.got = append(f.got, opts)
	return f.response, f.err
}

type syncCommand struct {
	name  string
	build func(*handlers.SyncHandler) *cli.Command
}

// syncCommands are the pull and push commands under test.
var syncCommands = []syncCommand{
	{name: "pull", build: commands.PullCommand},
	{name: "push", build: commands.PushCommand},
}

// runSync runs one sync command with the given arguments and a fake client. It
// returns stdout, stderr, and the command error; a non-nil error is the
// non-zero exit the CLI maps it to.
func runSync(t *testing.T, c syncCommand, client *fakeSyncClient, args ...string) (string, string, error) {
	t.Helper()

	cmd := c.build(handlers.NewSyncHandler(client, client, formatters.NewSyncFormatter()))
	var out, errOut bytes.Buffer
	cmd.Writer = &out
	cmd.ErrWriter = &errOut

	err := cmd.Run(context.Background(), append([]string{c.name}, args...))
	return out.String(), errOut.String(), err
}

// --env must reach the use case for both pull and push.
func TestPullAndPushEnvFlagReachesUseCase(t *testing.T) {
	for _, c := range syncCommands {
		t.Run(c.name, func(t *testing.T) {
			client := &fakeSyncClient{}

			out, errOut, err := runSync(t, c, client, "--env", "staging")
			if err != nil {
				t.Fatalf("%s --env staging failed: %v\nstdout: %s\nstderr: %s", c.name, err, out, errOut)
			}
			if len(client.got) != 1 {
				t.Fatalf("use case called %d times, want 1", len(client.got))
			}
			if got := client.got[0].EnvName; got != "staging" {
				t.Fatalf("use case got environment %q, want %q", got, "staging")
			}
		})
	}
}

// Without --env the use case keeps today's config-file behaviour, and --config
// still selects the config file.
func TestPullAndPushWithoutEnvUseConfigFile(t *testing.T) {
	for _, c := range syncCommands {
		t.Run(c.name, func(t *testing.T) {
			client := &fakeSyncClient{}

			out, errOut, err := runSync(t, c, client, "--config", "custom-envsyncrc.toml")
			if err != nil {
				t.Fatalf("%s --config failed: %v\nstdout: %s\nstderr: %s", c.name, err, out, errOut)
			}
			if len(client.got) != 1 {
				t.Fatalf("use case called %d times, want 1", len(client.got))
			}
			if got := client.got[0].ConfigPath; got != "custom-envsyncrc.toml" {
				t.Fatalf("use case got config path %q, want %q", got, "custom-envsyncrc.toml")
			}
			if got := client.got[0].EnvName; got != "" {
				t.Fatalf("use case got environment %q, want empty", got)
			}
			if got := client.got[0].OutputPath; got != "" {
				t.Fatalf("use case got output %q, want empty", got)
			}
			if client.got[0].Force {
				t.Fatal("use case got force, want false")
			}

			// Without --config the default config file is selected.
			defaults := &fakeSyncClient{}
			if _, _, err := runSync(t, c, defaults); err != nil {
				t.Fatalf("%s without flags failed: %v", c.name, err)
			}
			if got := defaults.got[0].ConfigPath; got != "envsyncrc.toml" {
				t.Fatalf("use case got config path %q, want %q", got, "envsyncrc.toml")
			}
			if got := defaults.got[0].EnvName; got != "" {
				t.Fatalf("use case got environment %q, want empty", got)
			}
			if got := defaults.got[0].OutputPath; got != "" {
				t.Fatalf("use case got output %q, want empty", got)
			}
			if defaults.got[0].Force {
				t.Fatal("use case got force, want false")
			}
		})
	}
}

// --output and --force are pull flags. They reach the use case with --env.
func TestPullOutputAndForceReachUseCase(t *testing.T) {
	client := &fakeSyncClient{}
	c := syncCommands[0]

	out, errOut, err := runSync(t, c, client, "--env", "staging", "--output", ".env.staging", "--force")
	if err != nil {
		t.Fatalf("pull --output --force failed: %v\nstdout: %s\nstderr: %s", err, out, errOut)
	}
	if len(client.got) != 1 {
		t.Fatalf("use case called %d times, want 1", len(client.got))
	}
	got := client.got[0]
	if got.EnvName != "staging" || got.OutputPath != ".env.staging" || !got.Force {
		t.Fatalf("use case got env %q output %q force %v", got.EnvName, got.OutputPath, got.Force)
	}
}

// push does not grow an --output flag.
func TestPushRejectsOutputFlag(t *testing.T) {
	c := syncCommands[1]
	_, _, err := runSync(t, c, &fakeSyncClient{}, "--output", ".env.staging")
	if err == nil {
		t.Fatal("push --output exited zero")
	}
}

// An unknown environment name must exit non-zero and its error text must never
// carry a secret value, neither from a wrapped cause nor from the response
// warnings.
func TestUnknownEnvExitsWithoutSecret(t *testing.T) {
	const secretValue = "hunter2-local-secret-value"

	for _, c := range syncCommands {
		t.Run(c.name, func(t *testing.T) {
			client := &fakeSyncClient{
				// Warnings carry local values, as the diff does for conflicts.
				response: sync.SyncResponse{
					Warnings: []string{"Conflict for key 'API_TOKEN': local='" + secretValue + "'"},
				},
				err: sync.NewNotFoundError(
					"environment \"stagin\" was not found",
					fmt.Errorf("upstream rejected value %q", secretValue),
				),
			}

			out, errOut, err := runSync(t, c, client, "--env", "stagin")
			if err == nil {
				t.Fatalf("%s --env stagin exited zero, want non-zero", c.name)
			}

			text := err.Error() + "\n" + out + "\n" + errOut
			if strings.Contains(text, secretValue) {
				t.Fatalf("error text contains a secret value:\n%s", text)
			}
			if !strings.Contains(text, "stagin") {
				t.Fatalf("error text does not name the unknown environment:\n%s", text)
			}
		})
	}
}

// A conflict warning names the key and neither of the two values. Exit stays 0.
func TestConflictWarningPrintsKeyOnly(t *testing.T) {
	const localSecret = "local-conflict-value-7f3a"
	const remoteSecret = "remote-conflict-value-91c2"

	warnings := []struct {
		name    string
		warning []string
	}{
		{
			name:    "legacy values",
			warning: []string{"Conflict for key 'API_TOKEN': remote='" + remoteSecret + "' local='" + localSecret + "'"},
		},
		{
			name:    "key only",
			warning: []string{"Conflict for key 'API_TOKEN'"},
		},
	}

	for _, c := range syncCommands {
		for _, warning := range warnings {
			t.Run(c.name+"/"+warning.name, func(t *testing.T) {
				client := &fakeSyncClient{
					response: sync.SyncResponse{
						Updated:   []domain.EnvironmentVariable{{Key: "API_TOKEN", Value: localSecret}},
						Conflicts: []domain.EnvironmentVariable{{Key: "API_TOKEN", Value: remoteSecret}},
						Warnings:  warning.warning,
					},
				}

				out, errOut, err := runSync(t, c, client)
				if err != nil {
					t.Fatalf("%s conflict exited non-zero", c.name)
				}
				text := out + "\n" + errOut
				if strings.Contains(text, localSecret) || strings.Contains(text, remoteSecret) {
					t.Fatal("printed conflict warning contains a variable value")
				}
				if !strings.Contains(text, "API_TOKEN") || !strings.Contains(text, "Conflict") {
					t.Fatal("printed conflict warning does not name the key")
				}
				if strings.Contains(text, "local=") || strings.Contains(text, "remote=") {
					t.Fatal("printed conflict warning still has a value field")
				}
			})
		}
	}
}

// The error text of a use case failure is rendered from the structured message
// only, so a wrapped cause cannot leak through either output mode.
func TestSyncErrorTextOmitsWrappedCause(t *testing.T) {
	const secretValue = "hunter2-local-secret-value"

	failing := &fakeSyncClient{
		err: sync.NewServiceError("failed to read remote environment variables",
			errors.New("upstream: "+secretValue)),
	}

	for _, c := range syncCommands {
		t.Run(c.name, func(t *testing.T) {
			for _, jsonMode := range []bool{false, true} {
				args := []string{}
				if jsonMode {
					// The root app registers --json; mirror that here.
					args = append(args, "--json")
				}

				handler := handlers.NewSyncHandler(failing, failing, formatters.NewSyncFormatter())
				cmd := c.build(handler)
				var out, errOut bytes.Buffer
				cmd.Writer = &out
				cmd.ErrWriter = &errOut

				root := &cli.Command{
					Name:     "envsync",
					Flags:    []cli.Flag{&cli.BoolFlag{Name: "json"}},
					Commands: []*cli.Command{cmd},
				}
				err := root.Run(context.Background(), append([]string{"envsync", c.name}, args...))
				if err == nil {
					t.Fatalf("%s json=%v exited zero, want non-zero", c.name, jsonMode)
				}
				text := err.Error() + "\n" + out.String() + "\n" + errOut.String()
				if strings.Contains(text, secretValue) {
					t.Fatalf("%s json=%v error text contains a secret value:\n%s", c.name, jsonMode, text)
				}
			}
		})
	}
}
