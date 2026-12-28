package handlers

import (
	"archive/tar"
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
	"testing"
	"time"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/upgrade"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
)

var upgradeSpec = flagSpec{bools: []string{"json", "check", "force"}, strs: []string{"version"}}

type fakeUpgrade struct {
	res *upgrade.Result
	err error
}

func (f *fakeUpgrade) Execute(context.Context, upgrade.Options) (*upgrade.Result, error) {
	return f.res, f.err
}

func TestUpgradeHandlerJSONAndHuman(t *testing.T) {
	h := NewUpgradeHandler(&fakeUpgrade{res: &upgrade.Result{
		Status:  upgrade.StatusUpgraded,
		Current: "v0.27.0-rc.94",
		Target:  "v0.27.0-rc.97",
		Path:    "/usr/local/bin/envsync",
		Message: "Upgraded envsync v0.27.0-rc.94 -> v0.27.0-rc.97",
	}}, formatters.NewUpgradeFormatter())

	out, _, err := runCLI(t, upgradeSpec, h.Upgrade, "--json")
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal([]byte(out), &got); err != nil {
		t.Fatalf("json=%q err=%v", out, err)
	}
	if got["status"] != "upgraded" || got["current"] != "v0.27.0-rc.94" || got["target"] != "v0.27.0-rc.97" {
		t.Fatalf("%s", out)
	}

	out, _, err = runCLI(t, upgradeSpec, h.Upgrade)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(out) != "Upgraded envsync v0.27.0-rc.94 -> v0.27.0-rc.97" {
		t.Fatalf("human=%q", out)
	}
}

func TestUpgradeHandlerJSONError(t *testing.T) {
	h := NewUpgradeHandler(&fakeUpgrade{err: os.ErrPermission}, formatters.NewUpgradeFormatter())
	out, _, err := runCLI(t, upgradeSpec, h.Upgrade, "--json")
	if err == nil {
		t.Fatal("expected error")
	}
	if !strings.Contains(out, `"error"`) {
		t.Fatalf("json error=%q", out)
	}
}

func TestUpgradeHandlerJSONCheckViaHTTPTest(t *testing.T) {
	dir := t.TempDir()
	dest := filepath.Join(dir, "envsync")
	if err := os.WriteFile(dest, []byte("old"), 0o755); err != nil {
		t.Fatal(err)
	}

	ver := "0.27.0-rc.97"
	archive := "envsync-cli_" + ver + "_Linux_x86_64.tar.gz"
	payload := handlerTarGz(t, "envsync", []byte("new"))
	sums := sha256hex(payload) + "  " + archive + "\n"

	mux := http.NewServeMux()
	mux.HandleFunc("GET /repos/EnvSync-Cloud/envsync/releases", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("User-Agent") != "envsync-cli" {
			t.Errorf("User-Agent=%q", r.Header.Get("User-Agent"))
		}
		_ = json.NewEncoder(w).Encode([]map[string]any{{
			"tag_name":     "v" + ver,
			"draft":        false,
			"prerelease":   true,
			"published_at": time.Date(2026, 4, 2, 0, 0, 0, 0, time.UTC).Format(time.RFC3339),
			"assets": []map[string]any{
				{"name": archive, "browser_download_url": "http://" + r.Host + "/files/" + archive},
				{"name": "checksums.txt", "browser_download_url": "http://" + r.Host + "/files/checksums.txt"},
			},
		}})
	})
	mux.HandleFunc("GET /files/{name}", func(w http.ResponseWriter, r *http.Request) {
		switch r.PathValue("name") {
		case archive:
			_, _ = w.Write(payload)
		case "checksums.txt":
			_, _ = w.Write([]byte(sums))
		default:
			http.NotFound(w, r)
		}
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	svc := services.NewUpgradeServiceWith(services.UpgradeServiceConfig{
		Client:     srv.Client(),
		APIBaseURL: srv.URL,
		LookupEnv:  func(string) (string, bool) { return "", false },
	})
	uc := upgrade.NewUseCaseWith(svc, func() (string, error) { return dest, nil }, "linux", "amd64")
	h := NewUpgradeHandler(uc, formatters.NewUpgradeFormatter())
	h.currentVersion = func() string { return "0.27.0-rc.94" }

	out, _, err := runCLI(t, upgradeSpec, h.Upgrade, "--json", "--check")
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal([]byte(out), &got); err != nil {
		t.Fatalf("json=%q err=%v", out, err)
	}
	if got["status"] != "available" {
		t.Fatalf("%s", out)
	}
	still, _ := os.ReadFile(dest)
	if string(still) != "old" {
		t.Fatalf("check replaced binary: %q", still)
	}

	out, _, err = runCLI(t, upgradeSpec, h.Upgrade)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(out) != "Upgraded envsync v0.27.0-rc.94 -> v0.27.0-rc.97" {
		t.Fatalf("human=%q", out)
	}
}

func handlerTarGz(t *testing.T, name string, body []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	if err := tw.WriteHeader(&tar.Header{Name: name, Mode: 0o755, Size: int64(len(body))}); err != nil {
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

func sha256hex(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}
