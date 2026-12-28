# EnvSync Web Dashboard

React 18 + Vite 7 dashboard shell. Dev server: `bun run dev` → http://localhost:8001. EE pages inject from `packages/envsync-enterprise-web`.

## Skills — load before working

| Task | Skill |
| ---- | ----- |
| Modules, routes, nav, settings tabs, build flavors, runtime config | `web-modules` |
| Playwright specs, seeding, login flows | `ui-e2e` |
| Styling, tokens, primitives | `design-tokens` |
| User-facing text | `product-copy` |

## Orientation

- **Module system** (`src/modules/`) — pages register as `WebModule[]`: `routes` (`WebRouteDefinition`: id, `layout` root|standalone, path/index, `loadComponent`, `redirectTo`, `requiredFeature`), `navGroups` (items with `requiredPermission`), `SettingsSection`/`ProjectSettingsTab`, `ScopeRule`. Composition: `coreWebModules` + `enterpriseWebModules` (only when `isEnterpriseDashboard`) + `externalWebModules`. There is also a web `load-modules.ts` mirroring the API's.
- **EE injection** — Vite alias `@enterprise-modules` resolves `envsync-enterprise-web` (enterprise/hosted builds) or `enterprise-modules.stub.ts` (OSS). `@shell` maps to this app's `src/` — the sanctioned import surface for EE pages.
- **Data** — API calls via `@envsync-cloud/envsync-ts-sdk` only (`src/api/base.ts` `getSDK()`); hooks per resource in `src/api/{resource}.api.ts`. Server state: React Query; client state: Context (`src/contexts/`).
- **Entitlements** — `requiredFeature` routes gate with `hasEntitledFeature` (`src/lib/entitlements`); nav items gate with `requiredPermission` against effective permissions.
- **Runtime config** — `window.__ENVSYNC_RUNTIME_CONFIG__` (`src/utils/runtime-config.ts`); only `VITE_*` variables reach the client, `VITE_API_BASE_URL` is the fallback origin.

## Engineering principles

- Register new dashboard surfaces as modules (`src/modules/core-modules.ts` or EE `WebModule[]`) — never ad-hoc entries in the router.
- Feature-gated UI must verify both states (gate on/off) before merging.
- Shared tokens come from `envsync-ui`; don't fork `:root`/`.dark`. App `src/components/ui/*` are shadcn copies — fix primitives upstream.

## Non-deducible repo traps

- Build flavors: `build:oss`, `build:enterprise`, `build:hosted`. Hosted Cloudflare (`deploy-fe` workflow) must use `build:hosted` — `build:oss` leaves EE modules empty.
- `bun run check:auth` fails on direct `useAuth` usage (`scripts/check-no-direct-use-auth.ts`) — go through the sanctioned hooks.
- UI E2E: CI prepares with `bun run e2e-setup reset` and builds the merged UI E2E env; regression runs with `ENVSYNC_UI_REQUIRE_FRESH_LOGIN=1`, `ENVSYNC_UI_WORKERS=1`. Local runs need the merged env layering, not just the root `.env`.
- User-facing copy says **Organization**; the only org-create API is `POST /auth/create-organization`.
- Run `bun run lint` before pushing.
