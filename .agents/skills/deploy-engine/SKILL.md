---
name: deploy-engine
description: Deployment engine and deploy CLIs (packages/deploy, deploy-cli, deploy-core). Use when changing deploy/upgrade/backup commands, stack or compose rendering, topology validation, key custody, or the enterprise deploy entry.
---

# Deploy Engine

`@envsync-cloud/deploy` (MIT, bin `envsync-deploy`) owns the engine (`src/cli.ts` + helpers). `@envsync-cloud/deploy-enterprise` is a thin entry: `ENVSYNC_DEPLOY_FORCE_EDITION=enterprise` then `import("@envsync-cloud/deploy/cli")`. `@envsync-cloud/deploy-core` holds plan/schema primitives (config loading, edition-aware topology validation, runtime env, frontend/release artifact planning). Direction EE → OSS only — engine logic never forks into `deploy-cli`.

## Invariants

- **Single API service** per stack; manage at `/api/v1/manage/...` on the API host. No management-api container in any plan (`deploy-core` is boundary-checked on this).
- Frontend `managementApiUrl` = `{apiBaseUrl}/api/v1/manage`.
- MCP runs `envsync_mcp` from the API image: `mcp.<root-domain>` → `/` + `/mcp`, Token Vault `/token_vault[/mcp]`. `/api/mcp` aliases stay on the API service while `MCP_API_ALIASES=true` (default).

## Backup & key custody

- `backup` writes an age-encrypted data backup; miniKMS private keys are excluded.
- `export-keys` writes a separate age-encrypted key bundle and identity file (both mode `0600`) for offline storage; restore data with `--keys` + `--keys-identity`.
- Upgrade DB snapshots are age-encrypted and pruned only during `backup`/upgrade runs once older than `upgrade.snapshot_retention_days` (default 7). No scheduled pruning.

## Commands

`preinstall`, `setup`, `bootstrap`, `deploy`, `promote`, `rollback`, `health`, `plan-topology`, `validate-topology`, `upgrade`, `upgrade-deps`, `get-env`, `set-env`, `vpn`, `license`, `org`, `backup`, `export-keys`, `restore`, `remove`. Operator guide: [DEPLOY.md](../../../DEPLOY.md).

## Verify

`bun run --filter @envsync-cloud/deploy test` (builds first). Tests cover deploy order, startup order (+`test:startup-order-60s` fixture), compose hygiene, protected secrets, key bundle, backup archive, DB pin, miniKMS TLS/migrations, render, rolling updates, replica health. `check:pack` before publishing. Edition behavior: `edition-policy` skill.
