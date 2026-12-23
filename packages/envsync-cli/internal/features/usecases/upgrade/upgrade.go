package upgrade

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/config"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/constants"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
)

type useCase struct {
	svc      services.UpgradeService
	execPath func() (string, error)
	goos     string
	goarch   string
}

func NewUseCase() UseCase {
	return NewUseCaseWith(services.NewUpgradeService(), resolveExecutable, runtime.GOOS, runtime.GOARCH)
}

func NewUseCaseWith(svc services.UpgradeService, execPath func() (string, error), goos, goarch string) UseCase {
	return &useCase{
		svc:      svc,
		execPath: execPath,
		goos:     goos,
		goarch:   goarch,
	}
}

func (uc *useCase) Execute(ctx context.Context, opts Options) (result *Result, err error) {
	ctx, end := telemetry.StartSpan(ctx, "app.upgrade",
		trace.WithAttributes(
			attribute.String("upgrade.current", opts.CurrentVersion),
			attribute.String("upgrade.target", opts.TargetVersion),
			attribute.Bool("upgrade.check", opts.Check),
			attribute.Bool("upgrade.force", opts.Force),
		))
	defer end(&err)

	rel, err := uc.resolveRelease(ctx, opts.TargetVersion)
	if err != nil {
		return nil, err
	}

	current := displayVersion(opts.CurrentVersion)
	target := displayVersion(rel.TagName)
	same := versionKey(opts.CurrentVersion) == versionKey(rel.TagName)

	if opts.Check {
		if same {
			return &Result{
				Status:  StatusUpToDate,
				Current: current,
				Target:  target,
				Message: fmt.Sprintf("Already up to date (%s)", target),
			}, nil
		}
		return &Result{
			Status:  StatusAvailable,
			Current: current,
			Target:  target,
			Message: fmt.Sprintf("Current: %s\nLatest:  %s", current, target),
		}, nil
	}

	if same && !opts.Force {
		return &Result{
			Status:  StatusUpToDate,
			Current: current,
			Target:  target,
			Message: fmt.Sprintf("Already up to date (%s)", target),
		}, nil
	}

	dest, err := uc.execPath()
	if err != nil {
		return nil, err
	}
	if err := persistCustomBackendURL(config.LinkerBackendURL(), constants.BackendURL); err != nil {
		return nil, err
	}
	if err := uc.svc.Install(ctx, rel, dest, uc.goos, uc.goarch); err != nil {
		return nil, err
	}

	return &Result{
		Status:  StatusUpgraded,
		Current: current,
		Target:  target,
		Path:    dest,
		Message: fmt.Sprintf("Upgraded envsync %s -> %s", current, target),
	}, nil
}

func (uc *useCase) resolveRelease(ctx context.Context, target string) (services.Release, error) {
	target = strings.TrimSpace(target)
	if target == "" {
		return uc.svc.LatestRelease(ctx)
	}
	return uc.svc.ReleaseByTag(ctx, normalizeTag(target))
}

func resolveExecutable() (string, error) {
	p, err := os.Executable()
	if err != nil {
		return "", fmt.Errorf("cannot resolve this executable: %w", err)
	}
	resolved, err := filepath.EvalSymlinks(p)
	if err != nil {
		return "", fmt.Errorf("cannot resolve this executable: %w", err)
	}
	return resolved, nil
}

func normalizeTag(v string) string {
	v = strings.TrimSpace(v)
	if v == "" || strings.HasPrefix(v, "v") {
		return v
	}
	return "v" + v
}

func versionKey(v string) string {
	return strings.TrimPrefix(strings.TrimSpace(v), "v")
}

func displayVersion(v string) string {
	v = strings.TrimSpace(v)
	if v == "" {
		return "unknown"
	}
	if v == "dev" {
		return v
	}
	return normalizeTag(v)
}

func persistCustomBackendURL(current, releaseDefault string) error {
	current = strings.TrimRight(strings.TrimSpace(current), "/")
	releaseDefault = strings.TrimRight(strings.TrimSpace(releaseDefault), "/")
	if current == "" || strings.EqualFold(current, releaseDefault) {
		return nil
	}

	saved, err := config.ReadConfigFile()
	if err != nil {
		if os.IsNotExist(err) {
			cfg := config.DefaultConfig()
			cfg.BackendURL = current
			return cfg.WriteConfigFile()
		}
		return fmt.Errorf("cannot preserve API origin before upgrade: %w", err)
	}
	existing := strings.TrimRight(strings.TrimSpace(saved.BackendURL), "/")
	if existing != "" && !strings.EqualFold(existing, releaseDefault) {
		return nil
	}
	saved.BackendURL = current
	if err := saved.WriteConfigFile(); err != nil {
		return fmt.Errorf("cannot preserve API origin before upgrade: %w", err)
	}
	return nil
}
