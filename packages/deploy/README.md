# @envsync-cloud/deploy

**License:** MIT  
**Binary:** `envsync-deploy`

Public OSS CLI for self-hosted EnvSync on Docker Swarm.

## Independence (no piggyback)

This package **owns** the deploy engine (`src/cli.ts` + helpers). It does **not** import
or spawn `packages/deploy-cli` / `@envsync-cloud/deploy-enterprise`.

| Package | Role |
|---------|------|
| `@envsync-cloud/deploy` | OSS engine + `envsync-deploy` bin |
| `@envsync-cloud/deploy-enterprise` | Thin EE entry: forces `edition=enterprise`, depends on this package |
| `@envsync-cloud/deploy-core` | Shared plan/schema primitives |

## Install

```bash
npm i -g @envsync-cloud/deploy
envsync-deploy --help
```

Full operator guide (OSS + Enterprise + Hosted): monorepo root [DEPLOY.md](../../DEPLOY.md).

## Enterprise

Private package `@envsync-cloud/deploy-enterprise` (`envsync-deploy-enterprise`) wraps
this engine with enterprise edition forced. Open-core direction: **EE → OSS**, never reverse.

Enterprise stacks run a **single API service** with manage routes at `/api/v1/manage/...` on the API host (no separate management-api container). Frontend `managementApiUrl` points at `{apiBaseUrl}/api/v1/manage`.

The full stack also runs `envsync_mcp` from the same API image (`bun run src/entrypoint.mcp.ts`). Traefik sends `mcp.<root-domain>` to that service. Main MCP is `/` and `/mcp`. Token Vault MCP is `/token_vault` and `/token_vault/mcp`. `/api/mcp` and `/api/token_vault/mcp` stay on the API service while `MCP_API_ALIASES` is true (the default). The API and MCP services both receive `MCP_ALLOWED_ORIGINS` (comma-separated). Configured origins are added to the built-in loopback and MCP Inspector defaults. An empty value keeps those defaults. Both services also receive `MCP_DCR_ENABLED` (`true` by default), `MCP_DCR_REDIRECT_ALLOWLIST` (empty), `MCP_DCR_RATE_LIMIT_MAX` (`10`), and `MCP_DCR_RATE_LIMIT_WINDOW_MS` (`60000`). `renderAtriumConfig` writes those same values as `registration.dcr_enabled`, `registration.dcr_redirect_allowlist`, `registration.dcr_rate_limit_max`, and `registration.dcr_rate_limit_window_ms`. Unset `MCP_DCR_ENABLED` is on. A present value is on only for the exact string `true`, so `false` turns discovery and Atrium registration off together. While the flag is off, authorization-server metadata omits `registration_endpoint`. A max outside 1–10000 or a window outside 1000–86400000 milliseconds fails the render. The window is a millisecond count.

## Backup and key custody

`envsync-deploy backup` writes an age-encrypted data backup. MiniKMS private keys are excluded. `envsync-deploy export-keys` writes a separate age-encrypted key bundle (mode `0600`) and identity file (mode `0600`) for offline storage. Restore a data backup with `--keys` and `--keys-identity`. Upgrade DB snapshots are age-encrypted. Snapshots older than `upgrade.snapshot_retention_days` (default 7) are pruned only during backup and upgrade runs: `envsync-deploy backup`, and an API upgrade that takes a DB snapshot (`envsync-deploy upgrade`, or `deploy` when `upgrade.db_snapshot_on_api_upgrade` is enabled). No scheduled job prunes them between runs.

## Build

```bash
bun run --filter @envsync-cloud/deploy build
bun run --filter @envsync-cloud/deploy test
```
