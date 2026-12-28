package services

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestArchiveName(t *testing.T) {
	t.Parallel()
	tests := []struct {
		version, goos, goarch, want string
	}{
		{"v0.27.0-rc.97", "darwin", "amd64", "envsync-cli_0.27.0-rc.97_Darwin_all.tar.gz"},
		{"0.27.0-rc.97", "darwin", "arm64", "envsync-cli_0.27.0-rc.97_Darwin_all.tar.gz"},
		{"0.27.0-rc.97", "linux", "amd64", "envsync-cli_0.27.0-rc.97_Linux_x86_64.tar.gz"},
		{"0.27.0-rc.97", "linux", "arm64", "envsync-cli_0.27.0-rc.97_Linux_arm64.tar.gz"},
		{"0.27.0-rc.97", "windows", "amd64", "envsync-cli_0.27.0-rc.97_Windows_x86_64.zip"},
		{"0.27.0-rc.97", "windows", "arm64", "envsync-cli_0.27.0-rc.97_Windows_arm64.zip"},
	}
	for _, tc := range tests {
		got, err := ArchiveName(tc.version, tc.goos, tc.goarch)
		if err != nil {
			t.Fatalf("ArchiveName(%q, %s/%s): %v", tc.version, tc.goos, tc.goarch, err)
		}
		if got != tc.want {
			t.Errorf("ArchiveName(%q, %s/%s)=%q, want %q", tc.version, tc.goos, tc.goarch, got, tc.want)
		}
	}

	if _, err := ArchiveName("1.0.0", "freebsd", "amd64"); err == nil {
		t.Fatal("expected error for unsupported OS")
	}
}

func TestPickLatestSkipsDrafts(t *testing.T) {
	t.Parallel()
	releases := []githubRelease{
		{TagName: "v0.27.0-rc.98", Draft: true, PublishedAt: time.Date(2026, 4, 3, 0, 0, 0, 0, time.UTC)},
		{TagName: "v0.27.0-rc.96", Draft: false, Prerelease: true, PublishedAt: time.Date(2026, 4, 1, 0, 0, 0, 0, time.UTC)},
		{TagName: "v0.27.0-rc.97", Draft: false, Prerelease: true, PublishedAt: time.Date(2026, 4, 2, 0, 0, 0, 0, time.UTC)},
	}
	got, err := pickLatest(releases)
	if err != nil {
		t.Fatal(err)
	}
	if got.TagName != "v0.27.0-rc.97" {
		t.Fatalf("got %s, want v0.27.0-rc.97", got.TagName)
	}
}

func TestExpectedSHA256(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	archive := "envsync-cli_0.27.0-rc.97_Linux_x86_64.tar.gz"
	sum := strings.Repeat("ab", 32)
	body := sum + "  " + archive + "\n" + strings.Repeat("cd", 32) + "  other.tar.gz\n"
	path := filepath.Join(dir, "checksums.txt")
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := expectedSHA256(path, archive)
	if err != nil {
		t.Fatal(err)
	}
	if got != sum {
		t.Fatalf("got %s, want %s", got, sum)
	}
	if _, err := expectedSHA256(path, "missing.tar.gz"); err == nil {
		t.Fatal("expected missing checksum error")
	}
}

func TestExtractTarGzAndReplaceUnix(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	archive := filepath.Join(dir, "cli.tar.gz")
	if err := os.WriteFile(archive, tarGzBytes(t, map[string][]byte{
		"README.md": []byte("docs"),
		"envsync":   []byte("new-unix-bin"),
	}), 0o644); err != nil {
		t.Fatal(err)
	}

	extracted := filepath.Join(dir, "extracted")
	if err := extractCLIBinary(archive, extracted, "linux"); err != nil {
		t.Fatal(err)
	}

	dest := filepath.Join(dir, "envsync")
	if err := os.WriteFile(dest, []byte("old-unix-bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := replaceExecutable(dest, extracted, "linux"); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(dest)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "new-unix-bin" {
		t.Fatalf("dest=%q", got)
	}
}

func TestExtractZipAndReplaceWindows(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	archive := filepath.Join(dir, "cli.zip")
	if err := os.WriteFile(archive, zipBytes(t, map[string][]byte{
		"README.md":   []byte("docs"),
		"envsync.exe": []byte("new-win-bin"),
	}), 0o644); err != nil {
		t.Fatal(err)
	}

	extracted := filepath.Join(dir, "extracted.exe")
	if err := extractCLIBinary(archive, extracted, "windows"); err != nil {
		t.Fatal(err)
	}

	dest := filepath.Join(dir, "envsync.exe")
	if err := os.WriteFile(dest, []byte("old-win-bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := replaceExecutable(dest, extracted, "windows"); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(dest)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "new-win-bin" {
		t.Fatalf("dest=%q", got)
	}
	if _, err := os.Stat(dest + ".old"); !os.IsNotExist(err) {
		t.Fatalf("stale .old still present: %v", err)
	}
}

func TestExtractZipKeepsEnvSyncExeWhenListedFirst(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	archive := filepath.Join(dir, "cli.zip")
	if err := os.WriteFile(archive, zipBytesInOrder(t, []string{
		"README.md",
		"envsync.exe",
		"envsync-cli.exe",
	}, map[string][]byte{
		"README.md":       []byte("docs"),
		"envsync.exe":     []byte("canonical-exe"),
		"envsync-cli.exe": []byte("legacy-exe"),
	}), 0o644); err != nil {
		t.Fatal(err)
	}
	dest := filepath.Join(dir, "out.exe")
	if err := extractCLIBinary(archive, dest, "windows"); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(dest)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "canonical-exe" {
		t.Fatalf("got %q", got)
	}
}

func TestReplaceWindowsUsesUniqueOldWhenLeftoverLocked(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	dest := filepath.Join(dir, "envsync.exe")
	if err := os.WriteFile(dest, []byte("old-win-bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	stuck := dest + ".old"
	if err := os.Mkdir(stuck, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(stuck, "locked"), []byte("cannot-delete"), 0o644); err != nil {
		t.Fatal(err)
	}
	src := filepath.Join(dir, "new.exe")
	if err := os.WriteFile(src, []byte("new-win-bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := replaceExecutable(dest, src, "windows"); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(dest)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "new-win-bin" {
		t.Fatalf("dest=%q", got)
	}
}

func TestExtractPrefersEnvSyncOverEnvSyncCLI(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	archive := filepath.Join(dir, "cli.tar.gz")
	if err := os.WriteFile(archive, tarGzBytes(t, map[string][]byte{
		"envsync-cli": []byte("legacy-name"),
		"envsync":     []byte("canonical"),
	}), 0o644); err != nil {
		t.Fatal(err)
	}
	dest := filepath.Join(dir, "out")
	if err := extractCLIBinary(archive, dest, "linux"); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(dest)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "canonical" {
		t.Fatalf("got %q", got)
	}
}

func TestExtractRejectsZipSlip(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	archive := filepath.Join(dir, "evil.tar.gz")
	if err := os.WriteFile(archive, tarGzBytes(t, map[string][]byte{
		"../envsync": []byte("pwned"),
	}), 0o644); err != nil {
		t.Fatal(err)
	}
	dest := filepath.Join(dir, "out")
	if err := extractCLIBinary(archive, dest, "linux"); err == nil {
		t.Fatal("expected zip-slip error")
	}
	if _, err := os.Stat(dest); !os.IsNotExist(err) {
		t.Fatal("must not write a binary from an unsafe path")
	}
}

func tarGzBytes(t *testing.T, files map[string][]byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for name, body := range files {
		hdr := &tar.Header{Name: name, Mode: 0o755, Size: int64(len(body))}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write(body); err != nil {
			t.Fatal(err)
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func zipBytes(t *testing.T, files map[string][]byte) []byte {
	t.Helper()
	names := make([]string, 0, len(files))
	for name := range files {
		names = append(names, name)
	}
	return zipBytesInOrder(t, names, files)
}

func zipBytesInOrder(t *testing.T, names []string, files map[string][]byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, name := range names {
		body := files[name]
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(body); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}
