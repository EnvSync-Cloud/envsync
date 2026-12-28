package handlers_test

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	gopty "github.com/aymanbagabas/go-pty"
	"github.com/joho/godotenv"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/commands"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/handlers"
	syncuc "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/sync"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/spinner"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
)

const pullSentinel = "pull-output-sentinel-9f3c2a"

// pullTempPrefix matches the temporary file prefix used by pull --output.
const pullTempPrefix = ".envsync-pull-"

type recordingSync struct {
	remote      []*domain.EnvironmentVariable
	localReads  int
	localWrites int
	remoteReads int
}

var _ services.SyncService = (*recordingSync)(nil)

func (r *recordingSync) ReadConfigData() (domain.SyncConfig, error) {
	return domain.SyncConfig{}, nil
}

func (r *recordingSync) ReadConfigDataFromPath(string) (domain.SyncConfig, error) {
	return domain.SyncConfig{AppName: "demo", EnvTypeName: "dev"}, nil
}

func (r *recordingSync) WriteConfigData(domain.SyncConfig) error { return nil }

func (r *recordingSync) SyncConfigExist() error { return nil }

func (r *recordingSync) ReadLocalEnv() (map[string]string, error) {
	r.localReads++
	return map[string]string{}, nil
}

func (r *recordingSync) ReadRemoteEnv(context.Context) ([]*domain.EnvironmentVariable, error) {
	r.remoteReads++
	return r.remote, nil
}

func (r *recordingSync) CalculateEnvDiff(map[string]string, map[string]string) *domain.EnvironmentSync {
	return nil
}

func (r *recordingSync) WriteLocalEnv(map[string]string) error {
	r.localWrites++
	return nil
}

func (r *recordingSync) WriteRemoteEnv(context.Context, *domain.EnvironmentSync) error { return nil }

type fileSnap struct {
	data []byte
	mode os.FileMode
	mod  time.Time
}

type pullResult struct {
	stdout      string
	stderr      string
	procOut     string
	procErr     string
	err         error
	remoteReads int
}

func TestPullOutput(t *testing.T) {
	t.Run("pull --output writes chosen file", func(t *testing.T) {
		dir := t.TempDir()
		envPath := filepath.Join(dir, ".env")
		writeMode(t, envPath, []byte("KEEP_LOCAL=yes\n"), 0o644)
		before := snapFile(t, envPath)

		remote := map[string]string{
			"API_URL":   "https://example.test/pull",
			"API_TOKEN": "pulled-value-alpha",
		}
		res := runPull(t, dir, remote, nil, "--output", ".env.staging")
		if res.err != nil {
			t.Fatalf("pull --output failed: %v\nstderr: %s", res.err, res.stderr)
		}
		assertNoSecret(t, "https://example.test/pull", res)
		assertNoSecret(t, "pulled-value-alpha", res)
		for _, phrase := range []string{".env.staging", "2 variables", "API_URL", "API_TOKEN", "Added (2):"} {
			if !strings.Contains(res.stdout, phrase) {
				t.Fatalf("stdout missing %q\n%s", phrase, res.stdout)
			}
		}
		outPath := filepath.Join(dir, ".env.staging")
		assertEnv(t, outPath, remote)
		if mode := snapFile(t, outPath).mode; mode != 0o600 {
			t.Fatalf("mode = %#o, want 0600", mode)
		}
		assertUnchanged(t, envPath, before)
		assertDirFiles(t, dir, "envsyncrc.toml", ".env", ".env.staging")
		if strings.Contains(res.procOut+res.procErr, pullTempPrefix) {
			t.Fatal("process output names a temporary file")
		}
	})

	t.Run("pull --output refuses overwrite without tty or force", func(t *testing.T) {
		dir := t.TempDir()
		envPath := filepath.Join(dir, ".env")
		writeMode(t, envPath, []byte("KEEP_LOCAL=yes\n"), 0o644)
		envBefore := snapFile(t, envPath)
		target := filepath.Join(dir, ".env.staging")
		writeMode(t, target, []byte("API_TOKEN="+pullSentinel+"-local\n"), 0o640)
		targetBefore := snapFile(t, target)

		res := runPull(t, dir, map[string]string{"API_TOKEN": pullSentinel + "-remote"}, nil, "--output", ".env.staging")
		if res.err == nil {
			t.Fatal("pull --output exited zero, want non-zero")
		}
		text := res.stdout + "\n" + res.stderr + "\n" + res.err.Error()
		if !strings.Contains(text, ".env.staging") || !strings.Contains(text, "--force") {
			t.Fatal("refusal does not name the file and --force")
		}
		if !strings.Contains(text, "without a TTY") {
			t.Fatal("refusal does not say it lacked a TTY")
		}
		if strings.Contains(text, "Overwrite") {
			t.Fatal("non-TTY pull prompted to overwrite")
		}
		assertNoSecret(t, pullSentinel, res)
		assertUnchanged(t, target, targetBefore)
		assertUnchanged(t, envPath, envBefore)
		assertDirFiles(t, dir, "envsyncrc.toml", ".env", ".env.staging")
	})

	t.Run("pull --output --force overwrites", func(t *testing.T) {
		dir := t.TempDir()
		envPath := filepath.Join(dir, ".env")
		writeMode(t, envPath, []byte("KEEP_LOCAL=yes\n"), 0o644)
		envBefore := snapFile(t, envPath)
		target := filepath.Join(dir, ".env.staging")
		writeMode(t, target, []byte("OLD_KEY=previous\nPORT=1\n"), 0o644)

		remote := map[string]string{"PORT": "2", "API_TOKEN": "pulled-value-beta"}
		res := runPull(t, dir, remote, nil, "--output", ".env.staging", "--force")
		if res.err != nil {
			t.Fatalf("pull --output --force failed: %v\nstderr: %s", res.err, res.stderr)
		}
		assertNoSecret(t, "pulled-value-beta", res)
		assertNoSecret(t, "previous", res)
		for _, phrase := range []string{".env.staging", "2 variables", "API_TOKEN", "PORT", "OLD_KEY", "Added (", "Changed (", "Removed ("} {
			if !strings.Contains(res.stdout, phrase) {
				t.Fatalf("stdout missing %q\n%s", phrase, res.stdout)
			}
		}
		assertEnv(t, target, remote)
		if mode := snapFile(t, target).mode; mode != 0o600 {
			t.Fatalf("mode = %#o, want 0600", mode)
		}
		assertUnchanged(t, envPath, envBefore)
		assertDirFiles(t, dir, "envsyncrc.toml", ".env", ".env.staging")
	})

	t.Run("pull --output summary masks values", func(t *testing.T) {
		dir := t.TempDir()
		target := filepath.Join(dir, ".env.staging")
		writeMode(t, target, []byte(strings.Join([]string{
			"OLD_KEY=" + pullSentinel + "-old",
			"API_TOKEN=" + pullSentinel + "-local",
			"PORT=1",
			"",
		}, "\n")), 0o644)
		remote := map[string]string{
			"API_TOKEN": pullSentinel + "-remote",
			"PORT":      "2",
			"NEW_KEY":   pullSentinel + "-new",
		}

		wrote := runPull(t, dir, remote, nil, "--output", ".env.staging", "--force")
		if wrote.err != nil {
			t.Fatal("masked pull failed")
		}
		for _, line := range []string{
			"Wrote .env.staging (3 variables)",
			"Added (1): NEW_KEY",
			"Changed (2): API_TOKEN, PORT",
			"Removed (1): OLD_KEY",
		} {
			if !strings.Contains(wrote.stdout, line) {
				t.Fatalf("summary missing %q", line)
			}
		}
		assertNoSecret(t, pullSentinel, wrote)
		assertEnv(t, target, remote)
		written := snapFile(t, target)

		again := runPull(t, dir, remote, nil, "--output", ".env.staging")
		if again.err != nil {
			t.Fatal("identical pull failed")
		}
		if !strings.Contains(again.stdout, ".env.staging is already up to date (3 variables)") {
			t.Fatal("identical pull did not report already up to date")
		}
		if strings.Contains(again.stdout, "Wrote ") {
			t.Fatal("identical pull wrote again")
		}
		assertNoSecret(t, pullSentinel, again)
		assertUnchanged(t, target, written)

		refusePath := filepath.Join(dir, ".env.refuse")
		writeMode(t, refusePath, []byte("API_TOKEN="+pullSentinel+"-keep\n"), 0o644)
		refuseBefore := snapFile(t, refusePath)
		refused := runPull(t, dir, map[string]string{"API_TOKEN": pullSentinel + "-other"}, nil, "--output", ".env.refuse")
		if refused.err == nil {
			t.Fatal("overwrite refusal exited zero")
		}
		assertNoSecret(t, pullSentinel, refused)
		assertUnchanged(t, refusePath, refuseBefore)

		badPath := filepath.Join(dir, ".env.bad")
		bad := []byte("API_TOKEN=\"" + pullSentinel + "-broken\n")
		writeMode(t, badPath, bad, 0o644)
		badBefore := snapFile(t, badPath)
		broken := runPull(t, dir, map[string]string{"API_TOKEN": pullSentinel + "-remote"}, nil, "--output", ".env.bad", "--force")
		if broken.err == nil {
			t.Fatal("malformed output file was accepted")
		}
		assertNoSecret(t, pullSentinel, broken)
		assertUnchanged(t, badPath, badBefore)
		if !strings.Contains(broken.stderr+broken.err.Error(), "failed to read") {
			t.Fatal("malformed file error is not a read failure")
		}
	})

	t.Run("pull --help documents --output and --force", func(t *testing.T) {
		cmd := commands.PullCommand(handlers.NewSyncHandler(
			syncuc.NewPullUseCaseWithService(&recordingSync{}),
			nil,
			formatters.NewSyncFormatter(),
		))
		var stdout, stderr bytes.Buffer
		cmd.Writer = &stdout
		cmd.ErrWriter = &stderr
		devNull, err := os.Open(os.DevNull)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = devNull.Close() })
		cmd.Reader = devNull
		if err := cmd.Run(context.Background(), []string{"pull", "--help"}); err != nil {
			t.Fatalf("pull --help: %v\n%s%s", err, stdout.String(), stderr.String())
		}
		text := stdout.String() + stderr.String()
		for _, phrase := range []string{"--output", "--force", "instead of .env", "without prompting"} {
			if !strings.Contains(text, phrase) {
				t.Fatalf("help missing %q\n%s", phrase, text)
			}
		}
	})

	t.Run("pull --output identical file is already up to date", func(t *testing.T) {
		dir := t.TempDir()
		target := filepath.Join(dir, ".env.staging")
		remote := map[string]string{"API_TOKEN": pullSentinel + "-same", "PORT": "8080"}
		if err := godotenv.Write(remote, target); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(target, 0o644); err != nil {
			t.Fatal(err)
		}
		before := snapFile(t, target)

		res := runPull(t, dir, remote, nil, "--output", ".env.staging", "--force")
		if res.err != nil {
			t.Fatal("identical pull failed")
		}
		if !strings.Contains(res.stdout, "already up to date") || !strings.Contains(res.stdout, ".env.staging") {
			t.Fatal("missing already up to date summary")
		}
		assertNoSecret(t, pullSentinel, res)
		assertUnchanged(t, target, before)
		if before.mode != 0o644 {
			t.Fatalf("fixture mode = %#o, want 0644", before.mode)
		}
	})

	t.Run("pull --output missing parent creates nothing", func(t *testing.T) {
		dir := t.TempDir()
		res := runPull(t, dir, map[string]string{"API_TOKEN": pullSentinel + "-remote"}, nil, "--output", filepath.Join("missing", ".env.staging"), "--force")
		if res.err == nil {
			t.Fatal("missing parent exited zero")
		}
		text := res.stderr + "\n" + res.err.Error()
		if !strings.Contains(text, "does not exist") || !strings.Contains(text, "missing") {
			t.Fatal("missing parent error does not name the directory")
		}
		assertNoSecret(t, pullSentinel, res)
		if _, err := os.Stat(filepath.Join(dir, "missing")); !os.IsNotExist(err) {
			t.Fatal("created the missing parent directory")
		}
		if res.remoteReads != 0 {
			t.Fatalf("remote was fetched %d times before the path check failed", res.remoteReads)
		}
		assertDirFiles(t, dir, "envsyncrc.toml")
	})

	t.Run("pull --output dash is rejected", func(t *testing.T) {
		dir := t.TempDir()
		res := runPull(t, dir, map[string]string{"API_TOKEN": pullSentinel + "-remote"}, nil, "--output", "-")
		if res.err == nil {
			t.Fatal("--output - exited zero")
		}
		text := res.stderr + "\n" + res.err.Error()
		if !strings.Contains(text, "not supported") {
			t.Fatal("--output - was not rejected")
		}
		assertNoSecret(t, pullSentinel, res)
		if _, err := os.Stat(filepath.Join(dir, "-")); !os.IsNotExist(err) {
			t.Fatal("created a file named -")
		}
		if res.remoteReads != 0 {
			t.Fatalf("remote was fetched %d times", res.remoteReads)
		}
	})

	t.Run("pull --output asks before overwrite on a tty", func(t *testing.T) {
		t.Run("yes", func(t *testing.T) {
			dir := t.TempDir()
			target := filepath.Join(dir, ".env.staging")
			writeMode(t, target, []byte("OLD_KEY=previous\n"), 0o644)
			remote := map[string]string{"API_TOKEN": "pulled-value-yes"}
			reader, restore := ttyReader(t, "y\n")
			defer restore()
			res := runPull(t, dir, remote, reader, "--output", ".env.staging")
			if res.err != nil {
				t.Fatal("accepted overwrite failed")
			}
			if !strings.Contains(res.stderr, "Overwrite .env.staging? [y/N]") {
				t.Fatal("TTY pull did not ask to overwrite")
			}
			assertNoSecret(t, "pulled-value-yes", res)
			assertEnv(t, target, remote)
			if mode := snapFile(t, target).mode; mode != 0o600 {
				t.Fatalf("mode = %#o, want 0600", mode)
			}
		})
		t.Run("no", func(t *testing.T) {
			dir := t.TempDir()
			target := filepath.Join(dir, ".env.staging")
			writeMode(t, target, []byte("OLD_KEY=previous\n"), 0o644)
			before := snapFile(t, target)
			reader, restore := ttyReader(t, "n\n")
			defer restore()
			res := runPull(t, dir, map[string]string{"API_TOKEN": "pulled-value-no"}, reader, "--output", ".env.staging")
			if res.err == nil {
				t.Fatal("declined overwrite exited zero")
			}
			text := res.stderr + "\n" + res.err.Error()
			if !strings.Contains(text, "Overwrite .env.staging? [y/N]") {
				t.Fatal("TTY pull did not ask to overwrite")
			}
			if !strings.Contains(text, "--force") || !strings.Contains(text, ".env.staging") {
				t.Fatal("declined overwrite does not name the file and --force")
			}
			assertNoSecret(t, "pulled-value-no", res)
			assertUnchanged(t, target, before)
		})
	})
}

func runPull(t *testing.T, dir string, remote map[string]string, reader *os.File, args ...string) pullResult {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, "envsyncrc.toml"), []byte("app_name = \"demo\"\nenv_type_name = \"dev\"\n"), 0o644); err != nil {
		t.Fatalf("write config: %v", err)
	}
	ownReader := false
	if reader == nil {
		var err error
		reader, err = os.Open(os.DevNull)
		if err != nil {
			t.Fatal(err)
		}
		ownReader = true
	}

	vars := make([]*domain.EnvironmentVariable, 0, len(remote))
	for key, value := range remote {
		vars = append(vars, &domain.EnvironmentVariable{Key: key, Value: value})
	}
	stub := &recordingSync{remote: vars}
	cmd := commands.PullCommand(handlers.NewSyncHandler(
		syncuc.NewPullUseCaseWithService(stub),
		nil,
		formatters.NewSyncFormatter(),
	))
	var stdout, stderr bytes.Buffer
	cmd.Writer = &stdout
	cmd.ErrWriter = &stderr
	cmd.Reader = reader

	var runErr error
	procOut, procErr := captureProcessStreams(t, func() {
		t.Chdir(dir)
		runErr = cmd.Run(context.Background(), append([]string{"pull"}, args...))
	})
	if ownReader {
		_ = reader.Close()
	}
	if stub.localReads != 0 || stub.localWrites != 0 {
		t.Fatalf("pull --output used the default env store (reads=%d writes=%d)", stub.localReads, stub.localWrites)
	}
	return pullResult{
		stdout:      stdout.String(),
		stderr:      stderr.String(),
		procOut:     procOut,
		procErr:     procErr,
		err:         runErr,
		remoteReads: stub.remoteReads,
	}
}

func captureProcessStreams(t *testing.T, fn func()) (string, string) {
	t.Helper()
	dir := t.TempDir()
	outFile, err := os.Create(filepath.Join(dir, "stdout"))
	if err != nil {
		t.Fatal(err)
	}
	errFile, err := os.Create(filepath.Join(dir, "stderr"))
	if err != nil {
		t.Fatal(err)
	}
	oldOut, oldErr := os.Stdout, os.Stderr
	os.Stdout, os.Stderr = outFile, errFile
	restored := false
	restore := func() {
		if restored {
			return
		}
		restored = true
		_ = outFile.Close()
		_ = errFile.Close()
		os.Stdout, os.Stderr = oldOut, oldErr
	}
	defer restore()
	fn()
	restore()
	out, err := os.ReadFile(outFile.Name())
	if err != nil {
		t.Fatal(err)
	}
	errOut, err := os.ReadFile(errFile.Name())
	if err != nil {
		t.Fatal(err)
	}
	return string(out), string(errOut)
}

func ttyReader(t *testing.T, answer string) (*os.File, func()) {
	t.Helper()
	p, err := gopty.New()
	if err != nil {
		t.Fatalf("pty: %v", err)
	}
	unix, ok := p.(gopty.UnixPty)
	if !ok {
		_ = p.Close()
		t.Fatal("pty is not a unix terminal")
	}
	slave := unix.Slave()
	if !spinner.IsTerminal(slave) {
		_ = p.Close()
		t.Fatal("pty slave is not a terminal")
	}
	if _, err := p.Write([]byte(answer)); err != nil {
		_ = p.Close()
		t.Fatal(err)
	}
	return slave, func() { _ = p.Close() }
}

func writeMode(t *testing.T, path string, data []byte, mode os.FileMode) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, mode); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
	if err := os.Chmod(path, mode); err != nil {
		t.Fatalf("chmod %s: %v", path, err)
	}
}

func snapFile(t *testing.T, path string) fileSnap {
	t.Helper()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("stat %s: %v", path, err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	return fileSnap{data: data, mode: info.Mode().Perm(), mod: info.ModTime()}
}

func assertUnchanged(t *testing.T, path string, before fileSnap) {
	t.Helper()
	after := snapFile(t, path)
	if string(after.data) != string(before.data) || after.mode != before.mode || !after.mod.Equal(before.mod) {
		t.Fatalf("%s was modified", path)
	}
}

func assertEnv(t *testing.T, path string, want map[string]string) {
	t.Helper()
	got, err := godotenv.Read(path)
	if err != nil {
		t.Fatalf("read %s failed", path)
	}
	if len(got) != len(want) {
		t.Fatalf("%s has %d variables, want %d", path, len(got), len(want))
	}
	for key, value := range want {
		if got[key] != value {
			t.Fatalf("%s does not contain key %s", path, key)
		}
	}
}

func assertNoSecret(t *testing.T, secret string, res pullResult) {
	t.Helper()
	parts := []string{res.stdout, res.stderr, res.procOut, res.procErr}
	if res.err != nil {
		parts = append(parts, res.err.Error())
	}
	for _, part := range parts {
		if strings.Contains(part, secret) {
			t.Fatal("command output contains the secret value")
		}
	}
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
