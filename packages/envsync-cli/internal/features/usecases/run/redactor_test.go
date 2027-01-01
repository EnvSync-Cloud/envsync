package run

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestRedactorReturnsChildStatus(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses sh")
	}

	for name, tc := range map[string]struct {
		script string
		want   int
	}{
		"success": {"exit 0", 0},
		"failure": {"exit 7", 7},
		"signal":  {"kill -TERM $$", 143},
	} {
		t.Run(name, func(t *testing.T) {
			script := filepath.Join(t.TempDir(), "child.sh")
			if err := os.WriteFile(script, []byte(tc.script+"\n"), 0o600); err != nil {
				t.Fatal(err)
			}
			if got := NewRedactor().Execute(context.Background(), []string{"sh", script}, nil); got != tc.want {
				t.Fatalf("status = %d, want %d", got, tc.want)
			}
		})
	}

	t.Run("missing command", func(t *testing.T) {
		if got := NewRedactor().Execute(context.Background(), []string{"envsync-no-such-command"}, nil); got != 1 {
			t.Fatalf("status = %d, want 1", got)
		}
	})
}
