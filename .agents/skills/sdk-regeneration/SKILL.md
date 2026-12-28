---
name: sdk-regeneration
description: Regenerating the generated SDKs after API changes. Use when routes, schemas, or operationIds changed, when openapi.json needs refreshing, or when reviewing diffs under sdks/.
---

# SDK Regeneration

Both SDKs are generated from the unified OpenAPI export (core + `/api/v1/manage` when EE modules load). Manage routes ship inside the same packages — there is no management SDK, ever. Never hand-edit `sdks/envsync-ts-sdk/src/**`, `sdks/envsync-go-sdk/sdk/**`, or `openapi.json` copies.

## Workflow

1. Finish the API change (`api-endpoints` skill) — operationIds must be unique.
2. TypeScript — in `sdks/envsync-ts-sdk`: `bun run generate:local && bun run build`. `scripts/gen.ts` exports the spec in-process from `packages/envsync-api/scripts/export-openapi.ts`; override with `OPENAPI_SPEC=<path-or-url>` or `ENVSYNC_API_URL=<origin>` for a live `/openapi`.
3. Go — copy the exported `openapi.json` into `sdks/envsync-go-sdk/`, run `./generator.sh` (Fern: `bunx fern-api generate --local`).
4. Rebuild consumers (`apps/envsync-web`, `packages/envsync-enterprise-web`, `apps/envsync-landing`, `packages/envsync-cli`) so type drift fails at compile time.

## Contracts to preserve

- `BASE` / `option.WithBaseURL` = API origin only (no `/api` prefix, no manage host); manage methods carry full `/api/v1/manage/...` paths.
- Multi-org bearer selection is the `X-EnvSync-Org-Id` header (bearer only).
- The CLI's build ldflags target `internal/config.backendURL`, `internal/config.telemetryURL`, `internal/telemetry.version`, `internal/features/commands.version` in the CLI, not SDK internals.
- If codegen fails on duplicate names, fix the API export — never the generated code.
