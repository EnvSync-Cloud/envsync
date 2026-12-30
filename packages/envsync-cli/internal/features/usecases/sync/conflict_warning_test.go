package sync

import (
	"strings"
	"testing"
)

const (
	conflictLocalSecret  = "local-conflict-value-7f3a"
	conflictRemoteSecret = "remote-conflict-value-91c2"
)

func TestConflictWarningsNameTheKeyOnly(t *testing.T) {
	remote := map[string]string{
		"API_TOKEN":   conflictRemoteSecret,
		"PLAIN":       "same",
		"ONLY_REMOTE": "remote-only-value-22bb",
	}
	local := map[string]string{
		"API_TOKEN":  conflictLocalSecret,
		"PLAIN":      "same",
		"ONLY_LOCAL": "local-only-value-33cc",
	}

	t.Run("push", func(t *testing.T) {
		diff, err := (&pushUseCase{}).calculateEnvDiff(remote, local)
		if err != nil {
			t.Fatal(err)
		}
		assertKeyOnlyConflict(t, diff)
		if len(diff.Updated) != 1 || diff.Updated[0].Key != "API_TOKEN" || diff.Updated[0].Value != conflictLocalSecret {
			t.Fatal("push conflict was not kept as a local update")
		}
	})

	t.Run("pull", func(t *testing.T) {
		diff, err := (&pullUseCase{}).calculateEnvDiff(remote, local)
		if err != nil {
			t.Fatal(err)
		}
		assertKeyOnlyConflict(t, diff)
		if len(diff.Updated) != 1 || diff.Updated[0].Key != "API_TOKEN" || diff.Updated[0].Value != conflictRemoteSecret {
			t.Fatal("pull conflict was not kept as a remote update")
		}
	})
}

func TestEqualValuesDoNotWarn(t *testing.T) {
	remote := map[string]string{"API_TOKEN": conflictRemoteSecret}
	local := map[string]string{"API_TOKEN": conflictRemoteSecret}

	for _, name := range []string{"push", "pull"} {
		t.Run(name, func(t *testing.T) {
			var (
				diff SyncResponse
				err  error
			)
			if name == "push" {
				diff, err = (&pushUseCase{}).calculateEnvDiff(remote, local)
			} else {
				diff, err = (&pullUseCase{}).calculateEnvDiff(remote, local)
			}
			if err != nil {
				t.Fatal(err)
			}
			if len(diff.Warnings) != 0 || len(diff.Updated) != 0 || len(diff.Conflicts) != 0 {
				t.Fatal("equal values produced a conflict")
			}
		})
	}
}

func assertKeyOnlyConflict(t *testing.T, diff SyncResponse) {
	t.Helper()
	if len(diff.Warnings) != 1 || diff.Warnings[0] != "Conflict for key 'API_TOKEN'" {
		t.Fatal("conflict warning is not the key-only line")
	}
	text := strings.Join(diff.Warnings, "\n")
	if strings.Contains(text, conflictLocalSecret) || strings.Contains(text, conflictRemoteSecret) {
		t.Fatal("conflict warning contains a variable value")
	}
	if strings.Contains(text, "local=") || strings.Contains(text, "remote=") {
		t.Fatal("conflict warning still has a value field")
	}
}
