# EnvSync Monorepo

Bun 1.3+ workspaces + Turborepo monorepo with one Go package (`packages/envsync-cli`, Go 1.26+). Dual license: MIT core, proprietary enterprise paths in-tree ([LICENSE](./LICENSE), [LICENSE.enterprise](./LICENSE.enterprise)). Edition matrix: [EDITIONING.md](./EDITIONING.md).

## Structure

| Directory                | Purpose                                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/envsync-api`   | Backend API — Hono on Bun; one process serves product `/api/*` and EE manage `/api/v1/manage/{module}/...` — has its own `packages/envsync-api/AGENTS.md` |
| `packages/envsync-cli`   | Go CLI `envsync` — has its own `packages/envsync-cli/AGENTS.md`                                                                              |
| `apps/envsync-web`       | Dashboard (React 18 + Vite 8, port 8001) — has its own `apps/envsync-web/AGENTS.md`                                                          |
| `apps/envsync-landing`   | Marketing site, Hosted only (port 8002)                                                                                                      |
| `packages/envsync-kernel` | Shared MIT kernel: HTTP errors, `ApiModule`/`ModuleRegistry`/`mountModules`                                                                  |
| `packages/envsync-ui`    | Shared MIT design tokens, Tailwind preset, primitives (`Button`, `Badge`, `Card`, `Input`)                                                   |
| `packages/envsync-analytics` | Shared MIT event names + audit→PostHog mapping (no PostHog runtime)                                                                       |
| `packages/envsync-enterprise` | Proprietary: manage module registry, EE services/engines/migrations                                                                     |
| `packages/envsync-enterprise-web` | Proprietary: dashboard `WebModule[]` + pages (Vite alias `@enterprise-modules`)                                                     |
| `packages/deploy`        | Public deploy CLI `@envsync-cloud/deploy` (bin `envsync-deploy`, Docker Swarm)                                                               |
| `packages/deploy-cli`    | Proprietary thin EE entry `@envsync-cloud/deploy-enterprise`                                                                                 |
| `packages/deploy-core`   | Shared deploy plan/schema primitives                                                                                                         |
| `sdks/envsync-ts-sdk`, `sdks/envsync-go-sdk` | Generated clients — product + manage in one package each                                                                     |
| `docker/atrium`          | Pinned Atrium OIDC image (`ghcr.io/bravo68web/atrium:0.2.0-rc.18`) config + branding                                                         |
| `scripts/`               | Repo tooling: `cli.ts`, `e2e-setup.ts`, `check-package-boundaries.ts`, release/smoke scripts                                                 |

## Common Commands

```bash
bun install                          # install all dependencies
cp .env.example .env                 # configure env vars
docker compose up -d                 # PostgreSQL, Redis, miniKMS, RustFS, Atrium, Mailpit, OpenFGA
bun run cli init                     # initialize RustFS bucket + Atrium clients
bun run cli create-dev-user --seed   # create dev user + sample data
bun run dev                          # start all services (Turbo)
bun run build                        # build all packages
bun run test:mock                    # unit tests (mocked dependencies)
bun run test:e2e                     # e2e tests (runs `e2e-setup init` first)
bun run check:boundaries             # package boundary guards
```

## Fast checks

| After you edit | Run | From |
| -------------- | --- | ---- |
| `apps/envsync-web`, `apps/envsync-landing` | `bun run lint --format agent` | the app directory |
| `packages/envsync-api` | `bunx oxfmt --check <files>` | `packages/envsync-api` |
| Any package with tests | `bun test <file>` | the package directory |

Lint rules for both apps are in `.oxlintrc.json`. Lint already reports 9 errors in `envsync-web` and 4 in `envsync-landing`; do not add new ones. Building needs Node 22.18+.

## CI & Generated Files

Every PR runs gitleaks, `bun run build`, the Go CLI build + `go vet`, mock tests (including `bun run check:boundaries` and release/deploy script tests), API E2E, and UI E2E (Playwright). `scan.yaml` runs SonarQube on `main`.

Never hand-edit generated files: `sdks/envsync-ts-sdk/src/**`, `sdks/envsync-go-sdk/sdk/**`, `sdks/**/openapi.json`, and shadcn copies of `src/components/ui/*` in apps (source of truth is `packages/envsync-ui`).

## Conventions

- **One API process** — manage mounts at `/api/v1/manage/{module}/...` on the core process when EE modules register. The separate `envsync-management-api` process and `sdks/envsync-management-*` packages are removed; do not reintroduce them. Org create is `POST /auth/create-organization` only.
- **Licenses** — `envsync-kernel`, `envsync-api`, `envsync-ui`, `envsync-analytics`, `deploy*`, apps, and SDKs are MIT; `envsync-enterprise`, `envsync-enterprise-web`, `deploy-cli` are proprietary. No proprietary package may be a **production** dependency of an MIT package (`bun run check:boundaries`); `envsync-enterprise-web` is a devDependency of `envsync-web` only.
- **Editions** — `ENVSYNC_EDITION` (`oss` | `enterprise`) is required with **no default**. `ENVSYNC_DEPLOYMENT_MODE` (`hosted` | `selfhosted`) defaults per edition in `EditionPolicyService`; self-host installs **must** set `selfhosted`. Deploy: [DEPLOY.md](./DEPLOY.md); self-host: [SELFHOSTING.md](./SELFHOSTING.md).
- **SDKs** — web/dashboard code consumes only `@envsync-cloud/envsync-ts-sdk`; the CLI consumes only `sdks/envsync-go-sdk`. Both cover product + manage on one API origin.
- **Env & config** — single root `.env` loaded via `load-root-env.ts`; new variables go through the Zod schema in `packages/envsync-api/src/utils/env.ts` (modules extend it via `extendEnvSchema`).
- **Copy** — say **Organization** (workspace is deprecated). Self-host multi-org limits come from entitlement claims, not `ENVSYNC_MAX_ORGS`.
- **Planning notes** — local `docs/` is gitignored; OSS clones don't need it.
- **Comments** — explain non-obvious _why_ (invariants, ordering constraints, temporary workarounds) — never _what_.

## Skills

`.agents/skills/` is the source of truth for conventions — load the relevant skill before working instead of guessing.

- `api-endpoints` — routes, controllers, services, validators, module registration, OpenAPI surface
- `api-testing` — mock + E2E tests, `e2e-setup`, license E2E
- `sdk-regeneration` — regenerating `envsync-ts-sdk` / `envsync-go-sdk` from the OpenAPI export
- `package-boundaries` — dependency and license rules enforced by `check:boundaries`
- `cli-commands` — Go CLI layers, telemetry, output and exit contracts
- `web-modules` — dashboard module system, build flavors, runtime config
- `ui-e2e` — Playwright harness, seeding, suite selection
- `deploy-engine` — deploy/upgrade/backup commands, topology, key custody
- `edition-policy` — edition, deployment mode, entitlements, org-create channels
- `design-tokens` — `envsync-ui` tokens, primitives, theme traps
- `product-copy` — user-facing text and naming

## API, CLI, Dashboard

Before working on anything in `packages/envsync-api`, `packages/envsync-cli`, or `apps/envsync-web`, read that package's `AGENTS.md` — it maps tasks to skills and covers orientation and repo-specific traps.
