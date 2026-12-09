---
name: api-endpoints
description: Conventions for EnvSync API surface code in packages/envsync-api and EE routes in packages/envsync-enterprise. Use when adding or changing routes, controllers, services, validators, module registration, env schema entries, database migrations, or OpenAPI output.
---

# API Endpoints

Every endpoint follows one layering, in order:

1. `src/validators/{resource}.validator.ts` — Zod schemas with `.openapi()` annotations
2. `src/services/{resource}.service.ts` — static methods, Kysely queries
3. `src/controllers/{resource}.controller.ts` — delegates to the service, handles errors, logs audit
4. `src/routes/{resource}.route.ts` — `describeRoute`, `zValidator`, permission middleware
5. Register the module entry in `src/modules/core-modules.ts` (`name`, `mountPath`, `createRouter`)

File naming is fixed: `{resource}.{controller,service,route,validator}.ts`.

## Rules

- **OpenAPI** — request bodies must be documented (`requireDocumentedRequestBodies`) and operationIds stay unique (`libs/openapi-disambiguate.ts`). Run `bun run scripts/export-openapi.ts` and regenerate SDKs when the surface changes (`sdk-regeneration` skill).
- **Env vars** — add to the base Zod schema in `src/utils/env.ts` or a module's `extendEnvSchema()`. Cross-field rules go in `superRefine`, not scattered checks.
- **Migrations** — Kysely migrations in `src/libs/db/migrations/` (modules can contribute more via `migrationDirectories()`); apply with `bun run db migrate`.
- **Background work** — long-running handlers register via the module's `registerBackgroundHandlers()`, which runs after boot.
- **EE routes** live in `envsync-enterprise` (`src/routes|controllers|validators/`, registered in `src/management-modules.ts`) and mount under `/api/v1/manage/{module}/...`. EE imports core only via `envsync-api/ports` or relative paths.

## Traps

- Org create is `POST /auth/create-organization` only.
- `X-EnvSync-Org-Id` is honored for bearer tokens only (`src/middlewares/auth.middleware.ts`); cookie sessions use the `envsync_active_membership` cookie (`/auth/switch-org` switches it); API-key requests ignore the header.
- Never add `envsync-enterprise` to `envsync-api`'s package.json (Turbo cycle) and never import the Hosted CMK wrap SDKs (`@aws-sdk/client-kms`, `@google-cloud/kms`, `@azure/*`) from core.
- Retired names stay gone: `/auth/create-workspace`, `MANAGEMENT_API_PORT`, `MANAGEMENT_DASHBOARD_URL`, `ENVSYNC_MANAGEMENT_WEB_ENABLED`.
- Every endpoint change ships a mock test and an E2E flow (`api-testing` skill).
