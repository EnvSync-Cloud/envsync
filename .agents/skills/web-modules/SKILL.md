---
name: web-modules
description: Dashboard module system and build conventions for apps/envsync-web and injected EE pages. Use when adding pages, routes, nav items, settings tabs, forms, runtime config, EE module wiring, or choosing a build flavor.
---

# Web Modules

Dashboard surfaces register as `WebModule[]` (`src/modules/types.ts`), never as ad-hoc router entries.

## Anatomy

- `routes: WebRouteDefinition[]` — `id`, `layout` (`root` | `standalone`), `path`/`index`, `loadComponent`, `redirectTo`, `requiredFeature`
- `navGroups: WebNavGroup[]` — items with `requiredPermission` (key of `EffectivePermissions`)
- `SettingsSection` / `ProjectSettingsTab` — settings surfaces keyed by `scopeId`
- `ScopeRule` — `(user: WhoAmIResponse) => boolean` for scope gating

Composition (`src/modules/load-modules.ts`): `coreWebModules` + `enterpriseWebModules` (only when `isEnterpriseDashboard` from runtime config) + `externalWebModules`. Entitlement gating uses `hasEntitledFeature` via `requiredFeature` (`src/lib/entitlements`).

## Injection & aliases

- Vite `@enterprise-modules` → `packages/envsync-enterprise-web` (enterprise/hosted builds) or `enterprise-modules.stub.ts` (OSS).
- `@shell` → `apps/envsync-web/src` — the only shell import surface for EE pages.

## Builds

`build:oss` (stub) · `build:enterprise` · `build:hosted` (`VITE_ENVSYNC_DEPLOYMENT_MODE=hosted`). Hosted Cloudflare (`deploy-fe`) must use `build:hosted`; `build:oss` leaves EE modules empty.

## Data & config

- API types/client: `@envsync-cloud/envsync-ts-sdk` only (`src/api/base.ts` `getSDK()`); React Query hooks per resource in `src/api/{resource}.api.ts`; client state in `src/contexts/`.
- Runtime config: `window.__ENVSYNC_RUNTIME_CONFIG__` (`src/utils/runtime-config.ts`); only `VITE_*` reaches the client, `VITE_API_BASE_URL` is the fallback origin.
- Verify feature-gated UI in both gate states. Styling: `design-tokens` skill. Tests: `ui-e2e` skill.
