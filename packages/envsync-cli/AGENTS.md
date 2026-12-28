# EnvSync CLI

Go CLI (`cmd/cli/main.go`, `urfave/cli`) for the platform. Build: `make build` → `bin/envsync`.

## Skills — load before working

| Task | Skill |
| ---- | ----- |
| Commands, handlers, use cases, services, repository, output | `cli-commands` |
| API surface changes needing client regen | `sdk-regeneration` |
| Edition/license behavior behind commands | `edition-policy` |
| User-facing strings | `product-copy` |

## Orientation

- **Layers** — `features/commands` (urfave definitions) → `features/handlers` → `features/usecases` → `services` → `repository` (HTTP via `sdks/envsync-go-sdk` only). Presentation lives in `presentation/{formatters,spinner,style,tui}`; user tokens in `config` (`{os.UserConfigDir}/envsync/config.json`); project file is `envsyncrc.toml` (`app_name` / `env_type_name`). There is no `actions/` layer.
- **Manage surface** — `repository/management_client.go` + `management_repository.go` call `/api/v1/manage/...` on the same `BackendURL` as product routes. No second host, no separate management SDK.
- **Build injection** — `make build` ldflags set `internal/config.backendURL` (default `http://localhost:8600`; origin only, no `/api`), `internal/config.telemetryURL`, `internal/telemetry.version`, and `internal/features/commands.version`. CI builds with the same symbol paths — keep them stable. `ENVSYNC_API_URL` overrides the baked origin at runtime.
- **Telemetry** — every action runs under a `cli/<command path>` span (`features/commands/root.go` `observe`); use cases span `app.<op>`, services span `svc.<domain>.<method>`; HTTP is auto-instrumented (`telemetry.NewInstrumentedTransport`). Logs (`logger.FromContext(ctx)`) carry `trace_id`/`span_id` and export via otelzap when `ENVSYNC_TELEMETRY_URL` is set (graceful no-op otherwise).

## Engineering principles

- **Span convention** — use cases require a named `err` result and `defer end(&err)`:

  ```go
  ctx, end := telemetry.StartSpan(ctx, "app.create", trace.WithAttributes(attribute.String("app.name", app.Name)))
  defer end(&err)
  ```

  `end` records failures on the span and logs them. Span attributes and log fields carry identifiers only (ids, names, paths) — never secrets, tokens, key material, or bodies.
- **Output contract** — stdout belongs to command output (`--json` is machine-consumable and stable); the spinner/TUI writes elsewhere. `FormatError`/`FormatJSONError` return `formatters.RenderedError` (message already displayed) and `main` exits 1 without re-printing; `FormatWarning` is non-fatal.

## Non-deducible repo traps

- New API calls go through the generated Go SDK — regenerate it instead of hand-writing HTTP (`sdk-regeneration`).
- Multi-org bearer requests can select an org with `X-EnvSync-Org-Id` (handled by the API's auth middleware); cookie sessions use the `envsync_active_membership` cookie instead.
- File log goes to `~/.local/envsync/logs/envsync.log` (macOS/Linux) or `~/envsync/logs/envsync.log` (Windows), JSON, rotated — there is no console logger; don't print diagnostics to stdout.
- Before pushing: `make lint` (golangci-lint) and `make tidy`. Releases are GoReleaser (`.goreleaser.yml`, `release.yml`).
