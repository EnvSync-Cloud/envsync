---
name: cli-commands
description: Conventions for the Go CLI in packages/envsync-cli. Use when adding or changing commands, handlers, use cases, services, repository calls, output formatting, config, logging, or telemetry.
---

# CLI Commands

Layered flow for every command (snake_case files):

1. `internal/features/commands/{feature}_commands.go` — urfave/cli definition
2. `internal/features/handlers/{feature}_handler.go` — handler
3. `internal/features/usecases/{domain}/` — orchestration
4. `internal/services/{domain}.go` — logic (interface + implementation)
5. `internal/repository/` — API calls (generated Go SDK only; `requests/`+`responses/` for payloads)
6. `internal/presentation/formatters` — output; `internal/domain` — types

There is no `actions/` layer.

## Telemetry

Use cases require a named `err` result and `defer end(&err)`:

```go
ctx, end := telemetry.StartSpan(ctx, "app.create", trace.WithAttributes(attribute.String("app.name", app.Name)))
defer end(&err)
```

- Spans: `cli/<command path>` per action, `app.<op>` per use case, `svc.<domain>.<method>` per service; HTTP auto-instrumented via `telemetry.NewInstrumentedTransport`.
- Log with `logger.FromContext(ctx)`; records carry `trace_id`/`span_id` and export via otelzap when `ENVSYNC_TELEMETRY_URL` is set.
- Attributes and log fields: identifiers only (ids, names, paths) — never secrets, tokens, key material, or bodies.

## Output & exit

- `--json` output goes to stdout and is machine-consumable and stable; spinner/TUI chrome never pollutes it.
- `FormatError`/`FormatJSONError` return `formatters.RenderedError` (message already rendered); `main` exits 1 without re-printing. `FormatWarning` is non-fatal.
- Diagnostics go to the rotating JSON file log (`~/.local/envsync/logs/envsync.log`, `~/envsync/logs/envsync.log` on Windows) — no console logger.

## Build & config

- `make build` injects `internal/config.backendURL` (origin only, no `/api`), `internal/config.telemetryURL`, `internal/telemetry.version`, `internal/features/commands.version` — keep those symbol paths stable. `ENVSYNC_API_URL` overrides at runtime; `~/.envsyncrc.toml` holds tokens/prefs.
- Manage calls go to `/api/v1/manage/...` on the same `BackendURL` (`repository/management_client.go`).
- Before pushing: `make lint` (golangci-lint), `make tidy`.
