package upgrade

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/config"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/constants"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
)

type ghFiles struct {
	mu        sync.Mutex
	downloads []string
	headers   []http.Header
	files     map[string][]byte
	releases  []map[string]any
	page2     []map[string]any
	byTag     map[string]map[string]any
}

func startGitHub(t *testing.T, g *ghFiles) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /repos/EnvSync-Cloud/envsync/releases", func(w http.ResponseWriter, r *http.Request) {
		g.mu.Lock()
		g.headers = append(g.headers, r.Header.Clone())
		g.mu.Unlock()
		if r.Header.Get("User-Agent") != "envsync-cli" {
			t.Errorf("User-Agent=%q", r.Header.Get("User-Agent"))
		}
		if r.URL.Query().Get("per_page") != "100" {
			t.Errorf("per_page=%q", r.URL.Query().Get("per_page"))
		}
		page := r.URL.Query().Get("page")
		if page == "2" {
			writeJSON(t, w, withAssetURLs(r, g.page2))
			return
		}
		writeJSON(t, w, withAssetURLs(r, g.releases))
	})
	mux.HandleFunc("GET /repos/EnvSync-Cloud/envsync/releases/tags/{tag}", func(w http.ResponseWriter, r *http.Request) {
		g.mu.Lock()
		g.headers = append(g.headers, r.Header.Clone())
		rel, ok := g.byTag[r.PathValue("tag")]
		g.mu.Unlock()
		if r.Header.Get("User-Agent") != "envsync-cli" {
			t.Errorf("User-Agent=%q", r.Header.Get("User-Agent"))
		}
		if !ok {
			http.NotFound(w, r)
			return
		}
		writeJSON(t, w, withAssetURL(r, rel))
	})
	mux.HandleFunc("GET /files/{name}", func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		g.mu.Lock()
		g.downloads = append(g.downloads, name)
		g.headers = append(g.headers, r.Header.Clone())
		body, ok := g.files[name]
		g.mu.Unlock()
		if r.Header.Get("User-Agent") != "envsync-cli" {
			t.Errorf("User-Agent=%q", r.Header.Get("User-Agent"))
		}
		if !ok {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write(body)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

func withAssetURLs(r *http.Request, releases []map[string]any) []map[string]any {
	out := make([]map[string]any, 0, len(releases))
	for _, rel := range releases {
		out = append(out, withAssetURL(r, rel))
	}
	return out
}

func withAssetURL(r *http.Request, rel map[string]any) map[string]any {
	cloned := cloneMap(rel)
	base := "http://" + r.Host + "/files/"
	rawAssets, _ := cloned["assets"].([]map[string]any)
	assets := make([]map[string]any, 0, len(rawAssets))
	for _, a := range rawAssets {
		ac := cloneMap(a)
		if name, _ := ac["name"].(string); name != "" {
			ac["browser_download_url"] = base + name
		}
		assets = append(assets, ac)
	}
	cloned["assets"] = assets
	return cloned
}

func cloneMap(in map[string]any) map[string]any {
	out := make(map[string]any, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

func writeJSON(t *testing.T, w http.ResponseWriter, v any) {
	t.Helper()
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(v); err != nil {
		t.Fatal(err)
	}
}

func rel(tag string, draft, pre bool, published time.Time, assets ...string) map[string]any {
	as := make([]map[string]any, 0, len(assets))
	for _, name := range assets {
		as = append(as, map[string]any{"name": name})
	}
	return map[string]any{
		"tag_name":     tag,
		"draft":        draft,
		"prerelease":   pre,
		"published_at": published.Format(time.RFC3339),
		"assets":       as,
	}
}

func isolateConfigDir(t *testing.T) {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	t.Setenv("APPDATA", t.TempDir())
}

func newUseCase(t *testing.T, srv *httptest.Server, dest, goos, goarch, token string) UseCase {
	t.Helper()
	isolateConfigDir(t)
	lookup := func(key string) (string, bool) {
		if key == "GITHUB_TOKEN" && token != "" {
			return token, true
		}
		return "", false
	}
	svc := services.NewUpgradeServiceWith(services.UpgradeServiceConfig{
		Client:     srv.Client(),
		APIBaseURL: srv.URL,
		LookupEnv:  lookup,
	})
	return NewUseCaseWith(svc, func() (string, error) { return dest, nil }, goos, goarch)
}

func writeDest(t *testing.T, dir, name, body string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func linuxArchive(ver string) string {
	return "envsync-cli_" + strings.TrimPrefix(ver, "v") + "_Linux_x86_64.tar.gz"
}

func winArchive(ver string) string {
	return "envsync-cli_" + strings.TrimPrefix(ver, "v") + "_Windows_x86_64.zip"
}

func checksumsFor(t *testing.T, files map[string][]byte) []byte {
	t.Helper()
	var b strings.Builder
	for name, body := range files {
		if name == "checksums.txt" {
			continue
		}
		b.WriteString(sha256Of(body))
		b.WriteString("  ")
		b.WriteString(name)
		b.WriteByte('\n')
	}
	return []byte(b.String())
}

func sha256Of(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func tarGzNamed(t *testing.T, binaryName string, body []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	hdr := &tar.Header{Name: binaryName, Mode: 0o755, Size: int64(len(body))}
	if err := tw.WriteHeader(hdr); err != nil {
		t.Fatal(err)
	}
	if _, err := tw.Write(body); err != nil {
		t.Fatal(err)
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func zipNamed(t *testing.T, binaryName string, body []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.Create(binaryName)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.Write(body); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestLatestRCSkipsDrafts(t *testing.T) {
	dir := t.TempDir()
	dest := writeDest(t, dir, "envsync", "old")
	archive := linuxArchive("0.27.0-rc.97")
	payload := tarGzNamed(t, "envsync", []byte("new-97"))
	files := map[string][]byte{archive: payload}
	files["checksums.txt"] = checksumsFor(t, files)

	g := &ghFiles{
		files: files,
		releases: []map[string]any{
			rel("v0.27.0-rc.98", true, true, time.Date(2026, 4, 3, 0, 0, 0, 0, time.UTC), archive, "checksums.txt"),
			rel("v0.27.0-rc.96", false, true, time.Date(2026, 4, 1, 0, 0, 0, 0, time.UTC), archive, "checksums.txt"),
			rel("v0.27.0-rc.97", false, true, time.Date(2026, 4, 2, 0, 0, 0, 0, time.UTC), archive, "checksums.txt"),
		},
	}
	srv := startGitHub(t, g)
	uc := newUseCase(t, srv, dest, "linux", "amd64", "")

	res, err := uc.Execute(context.Background(), Options{CurrentVersion: "0.27.0-rc.94"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Status != StatusUpgraded || res.Target != "v0.27.0-rc.97" {
		t.Fatalf("%+v", res)
	}
	got, _ := os.ReadFile(dest)
	if string(got) != "new-97" {
		t.Fatalf("binary=%q", got)
	}
}

func TestExplicitVersion(t *testing.T) {
	dir := t.TempDir()
	dest := writeDest(t, dir, "envsync", "old")
	archive := linuxArchive("0.26.0")
	payload := tarGzNamed(t, "envsync", []byte("pinned"))
	files := map[string][]byte{archive: payload}
	files["checksums.txt"] = checksumsFor(t, files)

	pinned := rel("v0.26.0", false, false, time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), archive, "checksums.txt")
	g := &ghFiles{
		files: files,
		releases: []map[string]any{
			rel("v0.27.0-rc.97", false, true, time.Date(2026, 4, 2, 0, 0, 0, 0, time.UTC), "other.tar.gz", "checksums.txt"),
		},
		byTag: map[string]map[string]any{"v0.26.0": pinned},
	}
	srv := startGitHub(t, g)
	uc := newUseCase(t, srv, dest, "linux", "amd64", "")

	res, err := uc.Execute(context.Background(), Options{
		CurrentVersion: "0.27.0-rc.94",
		TargetVersion:  "0.26.0",
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.Target != "v0.26.0" {
		t.Fatalf("%+v", res)
	}
	got, _ := os.ReadFile(dest)
	if string(got) != "pinned" {
		t.Fatalf("binary=%q", got)
	}
}

func TestAlreadyUpToDateAndForce(t *testing.T) {
	dir := t.TempDir()
	dest := writeDest(t, dir, "envsync", "old")
	archive := linuxArchive("0.27.0-rc.97")
	payload := tarGzNamed(t, "envsync", []byte("reinstalled"))
	files := map[string][]byte{archive: payload}
	files["checksums.txt"] = checksumsFor(t, files)
	g := &ghFiles{
		files: files,
		releases: []map[string]any{
			rel("v0.27.0-rc.97", false, true, time.Date(2026, 4, 2, 0, 0, 0, 0, time.UTC), archive, "checksums.txt"),
		},
	}
	srv := startGitHub(t, g)
	uc := newUseCase(t, srv, dest, "linux", "amd64", "")

	res, err := uc.Execute(context.Background(), Options{CurrentVersion: "v0.27.0-rc.97"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Status != StatusUpToDate || res.Message != "Already up to date (v0.27.0-rc.97)" {
		t.Fatalf("%+v", res)
	}
	if downloaded(g, archive) {
		t.Fatal("short-circuit must not download the archive")
	}
	got, _ := os.ReadFile(dest)
	if string(got) != "old" {
		t.Fatalf("binary changed: %q", got)
	}

	res, err = uc.Execute(context.Background(), Options{CurrentVersion: "0.27.0-rc.97", Force: true})
	if err != nil {
		t.Fatal(err)
	}
	if res.Status != StatusUpgraded {
		t.Fatalf("%+v", res)
	}
	got, _ = os.ReadFile(dest)
	if string(got) != "reinstalled" {
		t.Fatalf("binary=%q", got)
	}
}

func TestCheckDoesNotReplace(t *testing.T) {
	dir := t.TempDir()
	dest := writeDest(t, dir, "envsync", "old")
	archive := linuxArchive("0.27.0-rc.97")
	payload := tarGzNamed(t, "envsync", []byte("new"))
	files := map[string][]byte{archive: payload}
	files["checksums.txt"] = checksumsFor(t, files)
	g := &ghFiles{
		files: files,
		releases: []map[string]any{
			rel("v0.27.0-rc.97", false, true, time.Date(2026, 4, 2, 0, 0, 0, 0, time.UTC), archive, "checksums.txt"),
		},
	}
	srv := startGitHub(t, g)
	uc := newUseCase(t, srv, dest, "linux", "amd64", "")

	res, err := uc.Execute(context.Background(), Options{CurrentVersion: "0.27.0-rc.94", Check: true})
	if err != nil {
		t.Fatal(err)
	}
	if res.Status != StatusAvailable {
		t.Fatalf("%+v", res)
	}
	if !strings.Contains(res.Message, "Current: v0.27.0-rc.94") || !strings.Contains(res.Message, "Latest:  v0.27.0-rc.97") {
		t.Fatalf("message=%q", res.Message)
	}
	if downloaded(g, archive) {
		t.Fatal("--check must not download the archive")
	}
	got, _ := os.ReadFile(dest)
	if string(got) != "old" {
		t.Fatalf("binary changed: %q", got)
	}

	res, err = uc.Execute(context.Background(), Options{CurrentVersion: "0.27.0-rc.97", Check: true})
	if err != nil {
		t.Fatal(err)
	}
	if res.Status != StatusUpToDate {
		t.Fatalf("%+v", res)
	}
}

func TestChecksumMismatchDoesNotReplace(t *testing.T) {
	dir := t.TempDir()
	dest := writeDest(t, dir, "envsync", "old")
	archive := linuxArchive("0.27.0-rc.97")
	payload := tarGzNamed(t, "envsync", []byte("new"))
	g := &ghFiles{
		files: map[string][]byte{
			archive:         payload,
			"checksums.txt": []byte("0000000000000000000000000000000000000000000000000000000000000000  " + archive + "\n"),
		},
		releases: []map[string]any{
			rel("v0.27.0-rc.97", false, true, time.Date(2026, 4, 2, 0, 0, 0, 0, time.UTC), archive, "checksums.txt"),
		},
	}
	srv := startGitHub(t, g)
	uc := newUseCase(t, srv, dest, "linux", "amd64", "")

	_, err := uc.Execute(context.Background(), Options{CurrentVersion: "0.27.0-rc.94"})
	if err == nil || !strings.Contains(err.Error(), "SHA-256 mismatch") {
		t.Fatalf("err=%v", err)
	}
	got, _ := os.ReadFile(dest)
	if string(got) != "old" {
		t.Fatalf("binary replaced after checksum failure: %q", got)
	}
}

func TestChecksumPassAndJSONShape(t *testing.T) {
	dir := t.TempDir()
	dest := writeDest(t, dir, "envsync", "old")
	archive := linuxArchive("0.27.0-rc.97")
	payload := tarGzNamed(t, "envsync", []byte("new"))
	files := map[string][]byte{archive: payload}
	files["checksums.txt"] = checksumsFor(t, files)
	g := &ghFiles{
		files: files,
		releases: []map[string]any{
			rel("v0.27.0-rc.97", false, true, time.Date(2026, 4, 2, 0, 0, 0, 0, time.UTC), archive, "checksums.txt"),
		},
	}
	srv := startGitHub(t, g)
	uc := newUseCase(t, srv, dest, "linux", "amd64", "secret-token")

	res, err := uc.Execute(context.Background(), Options{CurrentVersion: "0.27.0-rc.94"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Message != "Upgraded envsync v0.27.0-rc.94 -> v0.27.0-rc.97" {
		t.Fatalf("message=%q", res.Message)
	}
	raw, err := json.Marshal(res)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"status", "current", "target", "path", "message"} {
		if _, ok := got[key]; !ok {
			t.Fatalf("json missing %s: %s", key, raw)
		}
	}
	if got["status"] != StatusUpgraded {
		t.Fatalf("status=%v", got["status"])
	}

	g.mu.Lock()
	defer g.mu.Unlock()
	foundAuth := false
	for _, h := range g.headers {
		if h.Get("Authorization") == "Bearer secret-token" {
			foundAuth = true
		}
		if strings.Contains(h.Get("Authorization"), "secret-token") && h.Get("Authorization") != "Bearer secret-token" {
			t.Fatalf("unexpected auth header %q", h.Get("Authorization"))
		}
	}
	if !foundAuth {
		t.Fatal("GITHUB_TOKEN was not sent")
	}
}

func TestWindowsZipUpgrade(t *testing.T) {
	dir := t.TempDir()
	dest := writeDest(t, dir, "envsync.exe", "old")
	archive := winArchive("0.27.0-rc.97")
	payload := zipNamed(t, "envsync.exe", []byte("new-win"))
	files := map[string][]byte{archive: payload}
	files["checksums.txt"] = checksumsFor(t, files)
	g := &ghFiles{
		files: files,
		releases: []map[string]any{
			rel("v0.27.0-rc.97", false, true, time.Date(2026, 4, 2, 0, 0, 0, 0, time.UTC), archive, "checksums.txt"),
		},
	}
	srv := startGitHub(t, g)
	uc := newUseCase(t, srv, dest, "windows", "amd64", "")

	res, err := uc.Execute(context.Background(), Options{CurrentVersion: "0.27.0-rc.94"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Status != StatusUpgraded {
		t.Fatalf("%+v", res)
	}
	got, _ := os.ReadFile(dest)
	if string(got) != "new-win" {
		t.Fatalf("binary=%q", got)
	}
}

func downloaded(g *ghFiles, name string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	for _, d := range g.downloads {
		if d == name {
			return true
		}
	}
	return false
}

func TestMissingChecksumsLine(t *testing.T) {
	dir := t.TempDir()
	dest := writeDest(t, dir, "envsync", "old")
	archive := linuxArchive("0.27.0-rc.97")
	payload := tarGzNamed(t, "envsync", []byte("new"))
	g := &ghFiles{
		files: map[string][]byte{
			archive:         payload,
			"checksums.txt": []byte(sha256Of([]byte("nope")) + "  other.tar.gz\n"),
		},
		releases: []map[string]any{
			rel("v0.27.0-rc.97", false, true, time.Date(2026, 4, 2, 0, 0, 0, 0, time.UTC), archive, "checksums.txt"),
		},
	}
	srv := startGitHub(t, g)
	uc := newUseCase(t, srv, dest, "linux", "amd64", "")
	_, err := uc.Execute(context.Background(), Options{CurrentVersion: "0.27.0-rc.94"})
	if err == nil || !strings.Contains(err.Error(), "not listed") {
		t.Fatalf("err=%v", err)
	}
	got, _ := os.ReadFile(dest)
	if string(got) != "old" {
		t.Fatalf("binary replaced: %q", got)
	}
}

func TestLatestReleaseTurnsPastDraftPages(t *testing.T) {
	dir := t.TempDir()
	dest := writeDest(t, dir, "envsync", "old")
	archive := linuxArchive("0.27.0-rc.97")
	payload := tarGzNamed(t, "envsync", []byte("from-page-2"))
	files := map[string][]byte{archive: payload}
	files["checksums.txt"] = checksumsFor(t, files)

	g := &ghFiles{
		files: files,
		releases: []map[string]any{
			rel("v0.27.0-rc.98", true, true, time.Date(2026, 4, 3, 0, 0, 0, 0, time.UTC), archive, "checksums.txt"),
		},
		page2: []map[string]any{
			rel("v0.27.0-rc.97", false, true, time.Date(2026, 4, 2, 0, 0, 0, 0, time.UTC), archive, "checksums.txt"),
		},
	}
	srv := startGitHub(t, g)
	uc := newUseCase(t, srv, dest, "linux", "amd64", "")

	res, err := uc.Execute(context.Background(), Options{CurrentVersion: "0.27.0-rc.94"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Target != "v0.27.0-rc.97" {
		t.Fatalf("%+v", res)
	}
	got, _ := os.ReadFile(dest)
	if string(got) != "from-page-2" {
		t.Fatalf("binary=%q", got)
	}
}

func TestUpgradeLeavesAuthConfigUntouched(t *testing.T) {
	dir := t.TempDir()
	dest := writeDest(t, dir, "envsync", "old")
	archive := linuxArchive("0.27.0-rc.97")
	payload := tarGzNamed(t, "envsync", []byte("new-97"))
	files := map[string][]byte{archive: payload}
	files["checksums.txt"] = checksumsFor(t, files)
	g := &ghFiles{
		files: files,
		releases: []map[string]any{
			rel("v0.27.0-rc.97", false, true, time.Date(2026, 4, 2, 0, 0, 0, 0, time.UTC), archive, "checksums.txt"),
		},
	}
	srv := startGitHub(t, g)
	uc := newUseCase(t, srv, dest, "linux", "amd64", "")

	existing := config.DefaultConfig()
	existing.BackendURL = constants.BackendURL
	existing.AuthConfig.AccessToken = "live-access"
	existing.AuthConfig.RefreshToken = "live-refresh"
	existing.AuthConfig.DeviceRegistrationPending = true
	if err := existing.WriteConfigFile(); err != nil {
		t.Fatal(err)
	}

	if _, err := uc.Execute(context.Background(), Options{CurrentVersion: "0.27.0-rc.94"}); err != nil {
		t.Fatal(err)
	}

	kept, err := config.ReadConfigFile()
	if err != nil {
		t.Fatal(err)
	}
	if kept.BackendURL != constants.BackendURL {
		t.Fatalf("backend_url=%q", kept.BackendURL)
	}
	if kept.AuthConfig.AccessToken != "live-access" || kept.AuthConfig.RefreshToken != "live-refresh" {
		t.Fatalf("upgrade rewrote credentials: %+v", kept.AuthConfig)
	}
	if !kept.AuthConfig.DeviceRegistrationPending {
		t.Fatal("upgrade cleared device registration pending")
	}

	custom := existing
	custom.BackendURL = "http://api.lvh.me:4000"
	if err := custom.WriteConfigFile(); err != nil {
		t.Fatal(err)
	}
	if _, err := uc.Execute(context.Background(), Options{CurrentVersion: "0.27.0-rc.94", Force: true}); err != nil {
		t.Fatal(err)
	}
	keptCustom, err := config.ReadConfigFile()
	if err != nil {
		t.Fatal(err)
	}
	if keptCustom.BackendURL != "http://api.lvh.me:4000" {
		t.Fatalf("custom origin was overwritten: %q", keptCustom.BackendURL)
	}
	if keptCustom.AuthConfig.AccessToken != "live-access" {
		t.Fatalf("second upgrade rewrote credentials: %+v", keptCustom.AuthConfig)
	}
}
