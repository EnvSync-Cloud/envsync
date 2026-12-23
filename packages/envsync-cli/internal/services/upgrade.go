package services

import (
	"archive/tar"
	"archive/zip"
	"bufio"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

const (
	githubRepo             = "EnvSync-Cloud/envsync"
	githubUserAgent        = "envsync-cli"
	checksumsName          = "checksums.txt"
	maxAPIBody             = 8 << 20
	maxAssetBytes          = 256 << 20
	githubReleasesPerPage  = 100
	githubReleasesMaxPages = 10
)

// Release is one GitHub release used by CLI self-upgrade.
type Release struct {
	TagName string
	Assets  []ReleaseAsset
}

// ReleaseAsset is a downloadable file attached to a release.
type ReleaseAsset struct {
	Name string
	URL  string
}

type UpgradeService interface {
	LatestRelease(ctx context.Context) (Release, error)
	ReleaseByTag(ctx context.Context, tag string) (Release, error)
	Install(ctx context.Context, rel Release, destPath, goos, goarch string) error
}

type UpgradeServiceConfig struct {
	Client     *http.Client
	APIBaseURL string
	LookupEnv  func(string) (string, bool)
}

type upgradeService struct {
	client     *http.Client
	apiBaseURL string
	lookupEnv  func(string) (string, bool)
}

func NewUpgradeService() UpgradeService {
	return NewUpgradeServiceWith(UpgradeServiceConfig{})
}

func NewUpgradeServiceWith(cfg UpgradeServiceConfig) UpgradeService {
	client := cfg.Client
	if client == nil {
		client = &http.Client{
			Timeout:   5 * time.Minute,
			Transport: telemetry.NewInstrumentedTransport(http.DefaultTransport),
		}
	}
	apiBaseURL := strings.TrimRight(cfg.APIBaseURL, "/")
	if apiBaseURL == "" {
		apiBaseURL = "https://api.github.com"
	}
	lookup := cfg.LookupEnv
	if lookup == nil {
		lookup = os.LookupEnv
	}
	return &upgradeService{
		client:     client,
		apiBaseURL: apiBaseURL,
		lookupEnv:  lookup,
	}
}

type githubRelease struct {
	TagName     string        `json:"tag_name"`
	Draft       bool          `json:"draft"`
	Prerelease  bool          `json:"prerelease"`
	PublishedAt time.Time     `json:"published_at"`
	CreatedAt   time.Time     `json:"created_at"`
	Assets      []githubAsset `json:"assets"`
}

type githubAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
}

func (r githubRelease) timestamp() time.Time {
	if !r.PublishedAt.IsZero() {
		return r.PublishedAt
	}
	return r.CreatedAt
}

func (r githubRelease) toRelease() Release {
	assets := make([]ReleaseAsset, 0, len(r.Assets))
	for _, a := range r.Assets {
		if a.Name == "" || a.BrowserDownloadURL == "" {
			continue
		}
		assets = append(assets, ReleaseAsset{Name: a.Name, URL: a.BrowserDownloadURL})
	}
	return Release{TagName: r.TagName, Assets: assets}
}

func (s *upgradeService) LatestRelease(ctx context.Context) (result Release, err error) {
	ctx, end := telemetry.StartSpan(ctx, "svc.upgrade.latest")
	defer end(&err)

	var releases []githubRelease
	for page := 1; page <= githubReleasesMaxPages; page++ {
		batch, err := s.listReleasePage(ctx, page)
		if err != nil {
			return Release{}, err
		}
		if len(batch) == 0 {
			break
		}
		releases = append(releases, batch...)
		if hasNonDraft(releases) {
			break
		}
	}
	picked, err := pickLatest(releases)
	if err != nil {
		return Release{}, err
	}
	return picked.toRelease(), nil
}

func (s *upgradeService) listReleasePage(ctx context.Context, page int) ([]githubRelease, error) {
	endpoint, err := s.apiURL("repos", githubRepo, "releases")
	if err != nil {
		return nil, err
	}
	u, err := url.Parse(endpoint)
	if err != nil {
		return nil, err
	}
	q := u.Query()
	q.Set("per_page", strconv.Itoa(githubReleasesPerPage))
	q.Set("page", strconv.Itoa(page))
	u.RawQuery = q.Encode()

	var releases []githubRelease
	if err := s.getJSON(ctx, u.String(), &releases); err != nil {
		return nil, err
	}
	return releases, nil
}

func hasNonDraft(releases []githubRelease) bool {
	for _, r := range releases {
		if !r.Draft && strings.TrimSpace(r.TagName) != "" {
			return true
		}
	}
	return false
}

func (s *upgradeService) ReleaseByTag(ctx context.Context, tag string) (result Release, err error) {
	ctx, end := telemetry.StartSpan(ctx, "svc.upgrade.release",
		trace.WithAttributes(attribute.String("release.tag", tag)))
	defer end(&err)

	endpoint, err := s.apiURL("repos", githubRepo, "releases", "tags", tag)
	if err != nil {
		return Release{}, err
	}

	var rel githubRelease
	if err := s.getJSON(ctx, endpoint, &rel); err != nil {
		return Release{}, fmt.Errorf("release %s: %w", tag, err)
	}
	if rel.TagName == "" {
		return Release{}, fmt.Errorf("release %s was not found", tag)
	}
	return rel.toRelease(), nil
}

func (s *upgradeService) Install(ctx context.Context, rel Release, destPath, goos, goarch string) (err error) {
	ctx, end := telemetry.StartSpan(ctx, "svc.upgrade.install",
		trace.WithAttributes(
			attribute.String("release.tag", rel.TagName),
			attribute.String("upgrade.goos", goos),
			attribute.String("upgrade.goarch", goarch),
		))
	defer end(&err)

	archive, err := ArchiveName(rel.TagName, goos, goarch)
	if err != nil {
		return err
	}
	archiveAsset, err := findAsset(rel.Assets, archive)
	if err != nil {
		return fmt.Errorf("release %s has no asset %s", rel.TagName, archive)
	}
	sumsAsset, err := findAsset(rel.Assets, checksumsName)
	if err != nil {
		return fmt.Errorf("release %s has no %s", rel.TagName, checksumsName)
	}

	tmp, err := os.MkdirTemp("", "envsync-upgrade-*")
	if err != nil {
		return fmt.Errorf("cannot create temp dir: %w", err)
	}
	defer func() { _ = os.RemoveAll(tmp) }()

	sumsPath := filepath.Join(tmp, checksumsName)
	archivePath := filepath.Join(tmp, archive)
	if err := s.downloadFile(ctx, sumsAsset.URL, sumsPath, maxAPIBody); err != nil {
		return fmt.Errorf("failed to download %s: %w", checksumsName, err)
	}
	if err := s.downloadFile(ctx, archiveAsset.URL, archivePath, maxAssetBytes); err != nil {
		return fmt.Errorf("failed to download %s: %w", archive, err)
	}

	expected, err := expectedSHA256(sumsPath, archive)
	if err != nil {
		return err
	}
	actual, err := fileSHA256(archivePath)
	if err != nil {
		return err
	}
	if actual != expected {
		return fmt.Errorf("SHA-256 mismatch for %s", archive)
	}

	extracted := filepath.Join(tmp, extractedBinaryName(goos))
	if err := extractCLIBinary(archivePath, extracted, goos); err != nil {
		return err
	}
	return replaceExecutable(destPath, extracted, goos)
}

func pickLatest(releases []githubRelease) (githubRelease, error) {
	var best *githubRelease
	for i := range releases {
		r := &releases[i]
		if r.Draft || strings.TrimSpace(r.TagName) == "" {
			continue
		}
		if best == nil || r.timestamp().After(best.timestamp()) {
			best = r
		}
	}
	if best == nil {
		return githubRelease{}, errors.New("no published GitHub releases found")
	}
	return *best, nil
}

// ArchiveName is the GoReleaser archive for this OS/arch. Version has no leading v.
func ArchiveName(version, goos, goarch string) (string, error) {
	ver := strings.TrimPrefix(strings.TrimSpace(version), "v")
	if ver == "" {
		return "", errors.New("release version is empty")
	}
	switch goos {
	case "darwin":
		switch goarch {
		case "amd64", "arm64":
			return fmt.Sprintf("envsync-cli_%s_Darwin_all.tar.gz", ver), nil
		}
	case "linux":
		switch goarch {
		case "amd64":
			return fmt.Sprintf("envsync-cli_%s_Linux_x86_64.tar.gz", ver), nil
		case "arm64":
			return fmt.Sprintf("envsync-cli_%s_Linux_arm64.tar.gz", ver), nil
		}
	case "windows":
		switch goarch {
		case "amd64":
			return fmt.Sprintf("envsync-cli_%s_Windows_x86_64.zip", ver), nil
		case "arm64":
			return fmt.Sprintf("envsync-cli_%s_Windows_arm64.zip", ver), nil
		}
	}
	return "", fmt.Errorf("upgrade is not supported on %s/%s", goos, goarch)
}

func extractedBinaryName(goos string) string {
	if goos == "windows" {
		return "envsync.exe"
	}
	return "envsync"
}

func findAsset(assets []ReleaseAsset, name string) (ReleaseAsset, error) {
	for _, a := range assets {
		if a.Name == name {
			return a, nil
		}
	}
	return ReleaseAsset{}, fmt.Errorf("%s not found in release assets", name)
}

func expectedSHA256(sumsPath, archive string) (string, error) {
	f, err := os.Open(sumsPath)
	if err != nil {
		return "", fmt.Errorf("failed to read %s: %w", checksumsName, err)
	}
	defer f.Close()

	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		name := strings.TrimPrefix(fields[len(fields)-1], "*")
		if filepath.Base(name) == archive {
			sum := strings.ToLower(fields[0])
			if _, err := hex.DecodeString(sum); err != nil || len(sum) != 64 {
				return "", fmt.Errorf("invalid SHA-256 for %s in %s", archive, checksumsName)
			}
			return sum, nil
		}
	}
	if err := sc.Err(); err != nil {
		return "", fmt.Errorf("failed to read %s: %w", checksumsName, err)
	}
	return "", fmt.Errorf("%s is not listed in %s", archive, checksumsName)
}

func fileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, io.LimitReader(f, maxAssetBytes+1)); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func extractCLIBinary(archivePath, destPath, goos string) error {
	lower := strings.ToLower(archivePath)
	switch {
	case strings.HasSuffix(lower, ".zip"):
		return extractZipBinary(archivePath, destPath, goos)
	case strings.HasSuffix(lower, ".tar.gz") || strings.HasSuffix(lower, ".tgz"):
		return extractTarGzBinary(archivePath, destPath, goos)
	default:
		return fmt.Errorf("unsupported archive format: %s", filepath.Base(archivePath))
	}
}

func extractTarGzBinary(archivePath, destPath, goos string) error {
	f, err := os.Open(archivePath)
	if err != nil {
		return err
	}
	defer f.Close()

	gz, err := gzip.NewReader(io.LimitReader(f, maxAssetBytes+1))
	if err != nil {
		return fmt.Errorf("invalid gzip archive: %w", err)
	}
	defer gz.Close()

	tr := tar.NewReader(gz)
	var found string
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return fmt.Errorf("invalid tar archive: %w", err)
		}
		if hdr.Typeflag != tar.TypeReg {
			continue
		}
		if !safeArchivePath(hdr.Name) {
			return fmt.Errorf("invalid path in archive: %s", hdr.Name)
		}
		name := preferredBinary(hdr.Name, goos, found)
		if name == "" || name == found {
			continue
		}
		if hdr.Size > maxAssetBytes {
			return fmt.Errorf("archive member %s is too large", hdr.Name)
		}
		if err := writeLimitedFile(destPath, tr, hdr.Size); err != nil {
			return err
		}
		found = name
	}
	if found == "" {
		return fmt.Errorf("archive did not contain an envsync binary")
	}
	return nil
}

func extractZipBinary(archivePath, destPath, goos string) error {
	r, err := zip.OpenReader(archivePath)
	if err != nil {
		return fmt.Errorf("invalid zip archive: %w", err)
	}
	defer r.Close()

	var found string
	var chosen *zip.File
	for _, zf := range r.File {
		if zf.FileInfo().IsDir() {
			continue
		}
		if !safeArchivePath(zf.Name) {
			return fmt.Errorf("invalid path in archive: %s", zf.Name)
		}
		name := preferredBinary(zf.Name, goos, found)
		if name == "" || name == found {
			continue
		}
		found = name
		chosen = zf
	}
	if chosen == nil {
		return fmt.Errorf("archive did not contain an envsync binary")
	}
	if chosen.UncompressedSize64 > maxAssetBytes {
		return fmt.Errorf("archive member %s is too large", chosen.Name)
	}
	rc, err := chosen.Open()
	if err != nil {
		return err
	}
	defer rc.Close()
	return writeLimitedFile(destPath, rc, int64(chosen.UncompressedSize64))
}

func preferredBinary(path, goos, current string) string {
	base := filepath.Base(filepath.ToSlash(path))
	rank := binaryRank(base, goos)
	if rank < 0 {
		return ""
	}
	if current == "" {
		return base
	}
	if binaryRank(base, goos) < binaryRank(current, goos) {
		return base
	}
	return current
}

func binaryRank(base, goos string) int {
	if goos == "windows" {
		switch base {
		case "envsync.exe":
			return 0
		case "envsync-cli.exe":
			return 1
		case "envsync":
			return 2
		case "envsync-cli":
			return 3
		}
		return -1
	}
	switch base {
	case "envsync":
		return 0
	case "envsync-cli":
		return 1
	}
	return -1
}

func safeArchivePath(name string) bool {
	if name == "" {
		return false
	}
	cleaned := filepath.ToSlash(name)
	if strings.HasPrefix(cleaned, "/") || strings.HasPrefix(cleaned, `\`) {
		return false
	}
	for _, part := range strings.Split(cleaned, "/") {
		if part == ".." {
			return false
		}
	}
	return true
}

func writeLimitedFile(dest string, r io.Reader, size int64) error {
	limit := size
	if limit <= 0 || limit > maxAssetBytes {
		limit = maxAssetBytes
	}
	f, err := os.OpenFile(dest, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o755)
	if err != nil {
		return err
	}
	defer f.Close()
	written, err := io.Copy(f, io.LimitReader(r, limit+1))
	if err != nil {
		return err
	}
	if written > limit {
		return fmt.Errorf("archive member is too large")
	}
	return f.Close()
}

func replaceExecutable(dest, src, goos string) error {
	if dest == "" {
		return errors.New("executable path is empty")
	}
	if goos == "windows" {
		return replaceWindows(dest, src)
	}
	return replaceUnix(dest, src)
}

func replaceUnix(dest, src string) error {
	tmp, err := writeSiblingTemp(dest, src)
	if err != nil {
		return mapWriteErr(dest, err)
	}
	if err := os.Chmod(tmp, 0o755); err != nil {
		_ = os.Remove(tmp)
		return mapWriteErr(dest, err)
	}
	if err := os.Rename(tmp, dest); err != nil {
		_ = os.Remove(tmp)
		return mapWriteErr(dest, err)
	}
	return nil
}

func replaceWindows(dest, src string) error {
	tmp, err := writeSiblingTemp(dest, src)
	if err != nil {
		return mapWriteErr(dest, err)
	}
	_ = os.Chmod(tmp, 0o755)

	cleanWindowsOldFiles(dest)

	old := dest + ".old"
	if err := os.Remove(old); err != nil && !os.IsNotExist(err) {
		old = fmt.Sprintf("%s.%d", old, time.Now().UnixNano())
	}
	if _, err := os.Stat(dest); err == nil {
		if err := os.Rename(dest, old); err != nil {
			_ = os.Remove(tmp)
			return mapWriteErr(dest, err)
		}
	}
	if err := os.Rename(tmp, dest); err != nil {
		_ = os.Rename(old, dest)
		_ = os.Remove(tmp)
		return mapWriteErr(dest, err)
	}
	if err := os.Remove(old); err != nil && !os.IsNotExist(err) {
		// The previous process may still lock dest.old; the next upgrade removes it.
	}
	return nil
}

func cleanWindowsOldFiles(dest string) {
	dir := filepath.Dir(dest)
	prefix := filepath.Base(dest) + ".old"
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		name := e.Name()
		if name == prefix || strings.HasPrefix(name, prefix+".") {
			_ = os.Remove(filepath.Join(dir, name))
		}
	}
}

func writeSiblingTemp(dest, src string) (string, error) {
	in, err := os.Open(src)
	if err != nil {
		return "", err
	}
	defer in.Close()

	out, err := os.CreateTemp(filepath.Dir(dest), ".envsync-upgrade-*")
	if err != nil {
		return "", err
	}
	tmp := out.Name()
	ok := false
	defer func() {
		_ = out.Close()
		if !ok {
			_ = os.Remove(tmp)
		}
	}()

	if _, err := io.Copy(out, in); err != nil {
		return "", err
	}
	if err := out.Close(); err != nil {
		return "", err
	}
	ok = true
	return tmp, nil
}

func mapWriteErr(dest string, err error) error {
	if err == nil {
		return nil
	}
	if os.IsPermission(err) || errors.Is(err, os.ErrPermission) {
		return fmt.Errorf("cannot write %s: permission denied. Rerun with sudo envsync upgrade", dest)
	}
	return fmt.Errorf("cannot write %s: %w", dest, err)
}

func (s *upgradeService) apiURL(parts ...string) (string, error) {
	return url.JoinPath(s.apiBaseURL, parts...)
}

func (s *upgradeService) getJSON(ctx context.Context, rawURL string, dest any) error {
	resp, err := s.do(ctx, rawURL, "application/vnd.github+json")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxAPIBody+1))
	if err != nil {
		return fmt.Errorf("failed to read GitHub API response: %w", err)
	}
	if int64(len(body)) > maxAPIBody {
		return errors.New("GitHub API response is too large")
	}
	if resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests {
		return fmt.Errorf("GitHub API returned %s. Set GITHUB_TOKEN to raise the rate limit", resp.Status)
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("GitHub API returned %s", resp.Status)
	}
	if err := json.Unmarshal(body, dest); err != nil {
		return fmt.Errorf("failed to parse GitHub API response: %w", err)
	}
	return nil
}

func (s *upgradeService) downloadFile(ctx context.Context, rawURL, dest string, limit int64) error {
	resp, err := s.do(ctx, rawURL, "")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("download returned %s", resp.Status)
	}
	f, err := os.Create(dest)
	if err != nil {
		return err
	}
	defer f.Close()
	written, err := io.Copy(f, io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return err
	}
	if written > limit {
		return errors.New("download is too large")
	}
	return f.Close()
}

func (s *upgradeService) do(ctx context.Context, rawURL, accept string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", githubUserAgent)
	if accept != "" {
		req.Header.Set("Accept", accept)
	}
	if token, ok := s.lookupEnv("GITHUB_TOKEN"); ok {
		token = strings.TrimSpace(token)
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("GitHub request failed: %w", err)
	}
	return resp, nil
}
