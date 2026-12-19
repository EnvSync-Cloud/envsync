package sync

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
	"github.com/joho/godotenv"
)

const pullSentinel = "pull-output-sentinel-9f3c2a"

// outputSyncStub is a SyncService whose remote environment is fixed in the test.
type outputSyncStub struct {
	remote      []*domain.EnvironmentVariable
	localReads  int
	localWrites int
	remoteReads int
}

var _ services.SyncService = (*outputSyncStub)(nil)

func (s *outputSyncStub) ReadConfigData() (domain.SyncConfig, error) {
	return domain.SyncConfig{}, nil
}

func (s *outputSyncStub) ReadConfigDataFromPath(string) (domain.SyncConfig, error) {
	return domain.SyncConfig{AppName: "demo", EnvTypeName: "dev"}, nil
}

func (s *outputSyncStub) WriteConfigData(domain.SyncConfig) error { return nil }

func (s *outputSyncStub) SyncConfigExist() error { return nil }

func (s *outputSyncStub) ReadLocalEnv() (map[string]string, error) {
	s.localReads++
	return map[string]string{}, nil
}

func (s *outputSyncStub) ReadRemoteEnv(context.Context) ([]*domain.EnvironmentVariable, error) {
	s.remoteReads++
	return s.remote, nil
}

func (s *outputSyncStub) CalculateEnvDiff(map[string]string, map[string]string) *domain.EnvironmentSync {
	return nil
}

func (s *outputSyncStub) WriteLocalEnv(map[string]string) error {
	s.localWrites++
	return nil
}

func (s *outputSyncStub) WriteRemoteEnv(context.Context, *domain.EnvironmentSync) error {
	return nil
}

func TestPullWithoutOutputWritesDotEnv(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	config := filepath.Join(dir, "envsyncrc.toml")
	if err := os.WriteFile(config, []byte("app_name = \"demo\"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	staging := []byte("STAGING=keep\n")
	if err := os.WriteFile(filepath.Join(dir, ".env.staging"), staging, 0o644); err != nil {
		t.Fatal(err)
	}

	stub := &outputSyncStub{remote: []*domain.EnvironmentVariable{{Key: "A", Value: "b"}}}
	uc := &pullUseCase{syncService: stub}
	if _, err := uc.Execute(context.Background(), SyncOptions{ConfigPath: config}); err != nil {
		t.Fatalf("pull without --output: %v", err)
	}

	got, err := godotenv.Read(filepath.Join(dir, ".env"))
	if err != nil {
		t.Fatal(err)
	}
	if got["A"] != "b" || len(got) != 1 {
		t.Fatalf("default .env = %#v", got)
	}
	after, err := os.ReadFile(filepath.Join(dir, ".env.staging"))
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != string(staging) {
		t.Fatal(".env.staging changed during a default pull")
	}
	if stub.localReads != 1 {
		t.Fatalf("local env reads = %d, want 1", stub.localReads)
	}
}

func TestPullOutputAtomicOnFailure(t *testing.T) {
	t.Run("pull --output atomic on failure", func(t *testing.T) {
		t.Run("injected rename error", func(t *testing.T) {
			dir := t.TempDir()
			work := t.TempDir()
			t.Chdir(work)
			target := filepath.Join(dir, ".env.staging")
			original := []byte("OLD_KEY=" + pullSentinel + "-old\n")
			if err := os.WriteFile(target, original, 0o644); err != nil {
				t.Fatal(err)
			}
			if err := os.Chmod(target, 0o644); err != nil {
				t.Fatal(err)
			}
			before, err := os.Stat(target)
			if err != nil {
				t.Fatal(err)
			}
			config := filepath.Join(work, "envsyncrc.toml")
			if err := os.WriteFile(config, []byte("app_name = \"demo\"\n"), 0o644); err != nil {
				t.Fatal(err)
			}

			sawTemp := false
			stub := &outputSyncStub{remote: []*domain.EnvironmentVariable{{
				Key:   "API_TOKEN",
				Value: pullSentinel + "-remote",
			}}}
			uc := &pullUseCase{
				syncService: stub,
				rename: func(oldPath, newPath string) error {
					if newPath != target {
						t.Errorf("rename destination = %s", newPath)
					}
					if !strings.HasPrefix(filepath.Base(oldPath), pullOutputTempPrefix) {
						t.Errorf("temp name = %s", filepath.Base(oldPath))
					}
					if _, statErr := os.Stat(oldPath); statErr != nil {
						t.Errorf("temp file missing before rename: %v", statErr)
					}
					sawTemp = true
					return errors.New("injected rename failure")
				},
			}
			_, err = uc.Execute(context.Background(), SyncOptions{
				ConfigPath: config,
				OutputPath: target,
				Force:      true,
			})
			if err == nil {
				t.Fatal("expected the injected rename to fail")
			}
			if strings.Contains(err.Error(), pullSentinel) {
				t.Fatal("error contains the secret value")
			}
			if !strings.Contains(err.Error(), "failed to replace") || !strings.Contains(err.Error(), target) {
				t.Fatalf("error = %v", err)
			}
			if !sawTemp {
				t.Fatal("rename was not attempted")
			}
			afterBytes, err := os.ReadFile(target)
			if err != nil {
				t.Fatal(err)
			}
			if string(afterBytes) != string(original) {
				t.Fatal("original file changed after a failed replace")
			}
			after, err := os.Stat(target)
			if err != nil {
				t.Fatal(err)
			}
			if after.Mode().Perm() != before.Mode().Perm() || !after.ModTime().Equal(before.ModTime()) {
				t.Fatal("original file metadata changed after a failed replace")
			}
			assertDirFiles(t, dir, ".env.staging")
			if _, statErr := os.Stat(filepath.Join(work, ".env")); !os.IsNotExist(statErr) {
				t.Fatal("default .env was written")
			}
			if stub.localReads != 0 || stub.localWrites != 0 {
				t.Fatalf("default env store used: reads=%d writes=%d", stub.localReads, stub.localWrites)
			}
		})

		t.Run("read-only directory", func(t *testing.T) {
			if os.Geteuid() == 0 {
				t.Skip("root ignores directory mode")
			}
			locked := t.TempDir()
			t.Cleanup(func() { _ = os.Chmod(locked, 0o755) })
			work := t.TempDir()
			t.Chdir(work)
			target := filepath.Join(locked, ".env.staging")
			original := []byte("OLD_KEY=" + pullSentinel + "-old\n")
			if err := os.WriteFile(target, original, 0o644); err != nil {
				t.Fatal(err)
			}
			config := filepath.Join(work, "envsyncrc.toml")
			if err := os.WriteFile(config, []byte("app_name = \"demo\"\n"), 0o644); err != nil {
				t.Fatal(err)
			}
			if err := os.Chmod(locked, 0o555); err != nil {
				t.Fatal(err)
			}

			stub := &outputSyncStub{remote: []*domain.EnvironmentVariable{{
				Key:   "API_TOKEN",
				Value: pullSentinel + "-remote",
			}}}
			uc := &pullUseCase{syncService: stub}
			_, err := uc.Execute(context.Background(), SyncOptions{
				ConfigPath: config,
				OutputPath: target,
				Force:      true,
			})
			if err == nil {
				t.Fatal("expected a read-only directory to fail the write")
			}
			if strings.Contains(err.Error(), pullSentinel) {
				t.Fatal("error contains the secret value")
			}
			if !strings.Contains(err.Error(), "temporary") {
				t.Fatalf("error = %v", err)
			}
			after, err := os.ReadFile(target)
			if err != nil {
				t.Fatal(err)
			}
			if string(after) != string(original) {
				t.Fatal("original file changed after a failed write")
			}
			assertDirFiles(t, locked, ".env.staging")
			if _, statErr := os.Stat(filepath.Join(work, ".env")); !os.IsNotExist(statErr) {
				t.Fatal("default .env was written")
			}
		})
	})
}

func assertDirFiles(t *testing.T, dir string, allowed ...string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	ok := make(map[string]bool, len(allowed))
	for _, name := range allowed {
		ok[name] = true
	}
	for _, entry := range entries {
		if !ok[entry.Name()] {
			t.Fatalf("unexpected file %s", entry.Name())
		}
	}
}
