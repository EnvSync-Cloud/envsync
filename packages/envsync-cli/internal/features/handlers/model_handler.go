package handlers

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/config"
	modeluc "github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/features/usecases/model"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/modelproxy"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/telemetry"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"
)

type ModelHandler struct {
	list       modeluc.ListProvidersUseCase
	formatter  *formatters.ModelFormatter
	certsDir   func() (string, error)
	backendURL func() string
	orgID      func() string
	transport  func() http.RoundTripper
	trust      func(string) modelproxy.TrustResult
	serve      func(context.Context, modelproxy.ServerConfig) error
}

func NewModelHandler() *ModelHandler {
	return &ModelHandler{
		list:       modeluc.NewListProvidersUseCase(),
		formatter:  formatters.NewModelFormatter(),
		certsDir:   config.CertsDir,
		backendURL: func() string { return config.New().BackendURL },
		orgID:      func() string { return strings.TrimSpace(config.New().AuthConfig.OrgID) },
		transport:  repository.NewAPIRoundTripper,
		trust:      modelproxy.TrustRoot,
		serve:      modelproxy.Serve,
	}
}

func (h *ModelHandler) List(ctx context.Context, cmd *cli.Command) error {
	rows, err := h.list.Execute(ctx)
	if err != nil {
		return h.formatError(cmd, err)
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, rows)
	}
	return h.formatter.FormatListTable(cmd.Writer, rows)
}

func (h *ModelHandler) Up(ctx context.Context, cmd *cli.Command) (err error) {
	bind, err := modelproxy.ParseBindURL(cmd.String("proxy"))
	if err != nil {
		return h.formatError(cmd, modeluc.NewValidationError(err.Error(), err))
	}

	ref := strings.TrimSpace(cmd.String("provider"))
	rows, err := h.list.Execute(ctx)
	if err != nil {
		return h.formatError(cmd, err)
	}
	provider, err := modeluc.ResolveProvider(rows, ref)
	if err != nil {
		return h.formatError(cmd, err)
	}

	ctx, end := telemetry.StartSpan(ctx, "app.model.up",
		trace.WithAttributes(
			attribute.String("model.provider.id", provider.ID),
			attribute.String("model.provider.name", provider.Name),
			attribute.String("model.bind.host", bind.Host),
			attribute.Int("model.bind.port", bind.Port),
		),
	)
	defer end(&err)

	dir, err := h.certsDir()
	if err != nil {
		return h.formatError(cmd, err)
	}
	material, err := modelproxy.EnsureMaterial(dir)
	if err != nil {
		return h.formatError(cmd, err)
	}

	skipTrust := cmd.Bool("no-trust") || cmd.Bool("skip-keychain")
	var trust modelproxy.TrustResult
	if skipTrust {
		trust = modelproxy.TrustResult{
			Skipped: true,
			Hint:    true,
			CAPath:  material.CACertPath,
			Status:  "skipped (--no-trust)",
		}
	} else {
		trust = h.trust(material.CACertPath)
		if trust.CAPath == "" {
			trust.CAPath = material.CACertPath
		}
	}

	backend, err := url.Parse(strings.TrimRight(strings.TrimSpace(h.backendURL()), "/"))
	if err != nil || backend.Scheme == "" || backend.Host == "" {
		return h.formatError(cmd, modeluc.NewValidationError("API URL is not valid; set ENVSYNC_API_URL or run envsync config set", err))
	}

	// The gateway id is stable across renames. The name is display-only.
	selector := strings.TrimSpace(provider.ID)
	if selector == "" {
		selector = provider.Name
	}
	handler := modelproxy.NewHandler(backend, provider.Name, selector, h.orgID(), h.transport())

	banner := formatters.UpBanner{
		ListenURL:    bind.URL,
		ProviderName: provider.Name,
		ProviderType: provider.Provider,
		CAPath:       material.CACertPath,
		TrustStatus:  trust.Status,
		TrustHint:    trust.Hint || skipTrust || !trust.Trusted,
	}

	runCtx, stop := signal.NotifyContext(ctx, os.Interrupt, syscall.SIGTERM)
	defer stop()

	printed := false
	onListen := func(addr net.Addr) {
		if printed {
			return
		}
		printed = true
		if cmd.Bool("json") {
			_ = h.formatter.FormatUpJSON(cmd.Writer, banner)
			return
		}
		_ = h.formatter.FormatUpBanner(cmd.Writer, banner)
		_ = addr
	}

	serveErr := h.serve(runCtx, modelproxy.ServerConfig{
		Bind:     bind,
		Material: material,
		Handler:  handler,
		OnListen: onListen,
	})
	if serveErr != nil && !errors.Is(serveErr, context.Canceled) {
		return h.formatError(cmd, serveErr)
	}
	return nil
}

func (h *ModelHandler) formatError(cmd *cli.Command, err error) error {
	if cmd.Bool("json") {
		return h.formatter.FormatJSONError(cmd.Writer, err)
	}
	var modelErr *modeluc.Error
	if errors.As(err, &modelErr) {
		return h.formatter.FormatError(cmd.ErrWriter, modelErr.Message)
	}
	return h.formatter.FormatError(cmd.ErrWriter, err.Error())
}
