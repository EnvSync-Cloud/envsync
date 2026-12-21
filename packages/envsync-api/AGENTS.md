# EnvSync API

Hono on Bun. One process serves product `/api/*`, and `/api/v1/manage/{module}/...` when EE modules register. Dev server: `bun run dev` (EE) or `bun run dev:oss` → http://localhost:4000.

## Skills — load before working

Load every skill matching the task; stack them when a task spans areas:

| Task | Skill |
| ---- | ----- |
| Routes, controllers, services, validators, module registration, env schema, migrations | `api-endpoints` |
| Mock or E2E tests, e2e environment setup | `api-testing` |
| OpenAPI export or SDK drift | `sdk-regeneration` |
| Dependencies, EE/MIT seams, retired artifacts | `package-boundaries` |
| Edition, license, entitlement, org-create behavior | `edition-policy` |
| Analytics event names / audit mapping | `product-copy` (naming), `packages/envsync-analytics` (events) |

## Orientation

- **Boot** — `entrypoint.ts` serves via `Bun.serve` behind a startup readiness gate: the listener is up immediately for orchestrators, `/health` stays unavailable until Postgres is reachable and boot finished (`libs/readiness.ts`). `entrypoint.enterprise.ts` registers EE manage modules first via a **relative** import (keeps `envsync-enterprise` out of package.json), then boots core. `entrypoint.mcp.ts` is the optional MCP host (same image, different command).
- **Modules** — routers are `ApiModule`s (`name`, `mountPath`, `createRouter`) listed in `src/modules/core-modules.ts` + `external-modules.ts`, mounted by `mountModules` (envsync-kernel). Modules may `extendEnvSchema()`, contribute `migrationDirectories()`, and `registerBackgroundHandlers()` (run after boot).
- **Manage surface** — `tryRegisterEnterpriseManageModules()` dynamically imports `envsync-enterprise` and registers the `management` bag under `MANAGE_API_PREFIX` (`/api/v1/manage`) when `EditionPolicyService.isManagementEnabled()`. It imports `envsync-enterprise/modules` first: the package barrel can fail under `bun --hot` circular reloads. The `mcp` module is dropped from the core bag when `MCP_API_ALIASES` is false.
- **OpenAPI** — `generateSpecs` (hono-openapi) in `src/app/factory.ts`, served at `/openapi` (+ `/docs` via Scalar). `libs/openapi-disambiguate.ts` uniquifies operationIds and enforces documented request bodies. Export for SDKs: `bun run scripts/export-openapi.ts`.
- **Env** — Zod schema in `src/utils/env.ts`; `ENVSYNC_EDITION` is required (`oss` | `enterprise`), no default. Cross-field rules live in `superRefine` (MCP paths/URLs, miniKMS TLS policy, `API_URL` required in production).
- **Middleware** (`src/middlewares/`) — auth, csrf, permission, org-feature, platform-admin, service-token-scope, setup-token, license-lock, cli, analytics.

## Engineering principles

- **Layering** — validator → service → controller → route → module registration. Services hold Kysely queries (static methods); controllers delegate, handle errors, log audit; routes wire `describeRoute`, `zValidator`, and permission middleware. Follow this even where older neighbors don't.
- **Trust boundaries** — validate untrusted input at the edge (Zod validators, env schema); inside, trust contracts instead of re-validating.
- **Error shape** — throw the kernel/`libs/errors` types (`NotFoundError`, `ValidationError`, …); the registered error handler owns HTTP mapping and logging.

## Non-deducible repo traps

- Never add `envsync-enterprise` to this package's dependencies or devDependencies (Turbo cycle); cross-package imports use `src/public/ports/` or relative paths only. Hosted CMK wrap SDKs (`@aws-sdk/client-kms`, `@google-cloud/kms`, `@azure/*`) must not be imported here. CI enforces both (`bun run check:boundaries`).
- `X-EnvSync-Org-Id` selects the org per bearer request at the API (`src/middlewares/auth.middleware.ts`); cookie sessions use the `envsync_active_membership` cookie, and API-key requests ignore the header. CLI commands authenticate as bearer tokens.
- Retired names must stay gone: `/auth/create-workspace`, `MANAGEMENT_API_PORT`, `MANAGEMENT_DASHBOARD_URL`, `ENVSYNC_MANAGEMENT_WEB_ENABLED` (boundary check greps `env.ts`).
- Every API change ships a mock test **and** an E2E flow; run `bun run test:mock` and `bun run test:e2e` from the repo root (the latter runs `e2e-setup init`). License E2E (`tests/e2e/flows/enterprise-license-lock.e2e.test.ts`) needs `ENVSYNC_E2E_LICENSE_KEY` and calls `https://license.envsync.cloud` in CI — no local license-server skips.
- Load simulation: `bun run scripts/sim.ts` (`SIM_WORKERS`, `SIM_DELAY_MS`).
