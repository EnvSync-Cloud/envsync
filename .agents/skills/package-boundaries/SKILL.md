---
name: package-boundaries
description: Dependency and license rules for the dual-license monorepo (no-piggyback program). Use when adding or removing dependencies, creating packages, touching EE/MIT seams, or anything scripts/check-package-boundaries.ts guards.
---

# Package Boundaries

Run `bun run check:boundaries` after any dependency or package-graph change. CI runs it in mock tests.

## Rules

- **Retired artifacts stay deleted** — `packages/envsync-management-api`, `sdks/envsync-management-ts-sdk`, `sdks/envsync-management-go-sdk`, `apps/envsync-management-web`, and the specific retired files the script lists (e.g. `app/management.ts`, `CreateWorkspaceDialog.tsx`). Retired env keys (`MANAGEMENT_API_PORT`, `MANAGEMENT_DASHBOARD_URL`, `ENVSYNC_MANAGEMENT_WEB_ENABLED`) stay out of `env.ts`.
- **No `envsync-enterprise` edge from `envsync-api`** — not in dependencies, not in devDependencies (Turbo cycle). Cross-imports use `envsync-api/ports` or relative paths (`entrypoint.enterprise.ts` pattern).
- **Hosted CMK wrap SDKs** (`@aws-sdk/client-kms`, `@google-cloud/kms`, `@azure/keyvault-keys`, `@azure/identity`) belong to `envsync-enterprise` only, with the deps in its package.json; core must not import them.
- **Licenses** — MIT: `envsync-kernel`, `envsync-api`, `envsync-ui`, `envsync-analytics`, `deploy`, `deploy-core`, apps, SDKs. Proprietary: `envsync-enterprise`, `envsync-enterprise-web`, `deploy-cli`. No proprietary package as a **production** dependency of an MIT package; `envsync-enterprise-web` is a devDependency of `envsync-web` only (Vite resolves it for enterprise builds).
- **Deploy split** — `@envsync-cloud/deploy` owns the engine and never imports or spawns `deploy-cli`; direction is EE → OSS.
- **Topology** — plans and `deploy-core` say single API + `/api/v1/manage`; a management-api service must not appear in any plan.

## New packages

Place by license and layer (graph in [EDITIONING.md](../../../EDITIONING.md)). MIT packages stay free of EE knowledge; the extension seams are the kernel `ModuleRegistry` (API) and `WebModule[]` (dashboard).
