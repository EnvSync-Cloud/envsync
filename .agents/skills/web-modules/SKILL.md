---
name: web-modules
description: How dashboard pages, server functions, editions and settings fit together in apps/envsync-web and packages/envsync-enterprise-web. Use when adding a page, route, nav item, settings page, form or enterprise page, or when choosing a build or server setting.
---

# Dashboard pages and editions

The dashboard is a TanStack Start app that renders on a Bun server. Read `apps/envsync-web/AGENTS.md` first: it covers the server-only API rule, secret values, page states and the steps for adding a page.

## Pages

- Core pages: `apps/envsync-web/src/routes/app/**`. Pages outside the dashboard, such as sign-in: `src/routes/open/**`.
- Enterprise pages: `packages/envsync-enterprise-web/src/routes/**`. `vite.config.ts` mounts them in the same tree, and an OSS build leaves the folder out.
- Navigation: `src/lib/nav.ts` for core pages. Enterprise pages are listed in `packages/envsync-enterprise-web/src/modules.ts` (`extraPages`), with `first` or `after` for their place in the group.
- Aliases: `@/` and `@shell/` are `apps/envsync-web/src`, and enterprise code uses `@shell/`. `@enterprise-modules` is the enterprise `modules.ts`, or `src/lib/enterprise-modules.stub.ts` in an OSS build.

## Who sees what

- `accessOf` (`src/lib/access.ts`) turns the person's permissions and plan into `can.*`. Use `useAccess()` in a page and pass the answer to `Page` as `allowed`.
- Plan features: `can.planned("<feature>")`. Plan limits: `usePlanLimit` and `PlanNote`.
- Edition at build time: `__ENTERPRISE__`. Hosted or self-hosted at run time: `publicConfig().hosted`, where unset means self-hosted.
- Look at a gated page both with and without the feature.

## Builds

`build:oss` · `build:enterprise` · `build:hosted`. Each makes `dist/`, which `docker/web.Dockerfile` turns into an image: `envsync-web-oss` and `envsync-web` for a release, `envsync-web:hosted` from `deploy-fe.yaml`. A `build:oss` image has no enterprise pages, so never ship it to Hosted.

## Settings

The server reads them when it starts (`src/server/env.server.ts`), so one image fits every install. Only what `publicConfig()` returns reaches the browser.

Styling: `design-tokens` skill. Browser tests: `ui-e2e` skill.
