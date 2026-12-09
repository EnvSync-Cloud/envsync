---
name: api-testing
description: Test requirements for packages/envsync-api changes. Use when writing or reviewing mock or E2E tests, setting up the e2e environment, or deciding what a change must cover.
---

# API Testing

Every API change ships **both**:

- Mock test — `tests/mock/{feature}.test.ts`, unit level with mocked Vault/DB/FGA
- E2E flow — `tests/e2e/flows/{feature}.e2e.test.ts`, real services via Docker

## Running

From the repo root (required for `test:e2e` — it runs `e2e-setup init` first):

```bash
bun run test:mock
bun run test:e2e
```

Directly in `packages/envsync-api`: `bun test tests/mock`; `bun run test:e2e` preloads `tests/e2e/helpers/real-setup.ts`.

## Environment

`bun run scripts/e2e-setup.ts {init|reset|cleanup}` manages the e2e environment: starts docker services, waits for Postgres/OpenFGA/Mailpit/Atrium/miniKMS, creates the `envsync_e2e_test` database, bootstraps the Atrium client and OpenFGA model, and writes `packages/envsync-api/.env.e2e.test`. `reset` wipes docker/data state first — use it for CI-like runs.

## Rules

- Name test files after the feature. E2E flows cover the visible lifecycle (create → read → update → permissions → delete); mock tests own edge cases and error mapping.
- Don't test static copy, constants, or pass-through wrappers.
- License E2E (`tests/e2e/flows/enterprise-license-lock.e2e.test.ts`) requires `ENVSYNC_E2E_LICENSE_KEY` and calls `https://license.envsync.cloud` in CI. Never add local license-server skips for public CI.
- Dashboard flows use the Playwright harness instead (`ui-e2e` skill).
