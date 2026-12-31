---
name: landing-pages
description: Marketing site at apps/envsync-landing (TanStack Start, prerendered). Use when adding or editing landing pages, demos, pricing or copy there, or when its build, redirects, invite pages or cookie consent misbehave.
---

# Landing pages

Read [AGENTS.md](../../../apps/envsync-landing/AGENTS.md) for where things go, [README.md](../../../apps/envsync-landing/README.md) for setup and [DESIGN.md](../../../apps/envsync-landing/DESIGN.md) before changing anything visible. The site does not use `packages/envsync-ui`. For demos and the dashboard, load `landing-demos`.

## Rules the build does not enforce

- **A new page goes in `PAGE_PATHS`** (`src/content/pages.ts`). Otherwise it works in dev and is a 404 in production.
- **Its search text goes in `SEARCH_PAGES`** (`src/content/search.ts`), then run `bun run images`. A test fails while the text or the share image is missing.
- **Parts below the fold are lazy.** Import them from `src/components/nearby-parts.ts`, and preload them in the route's `loader`. Skipping the loader drops them from the HTML.
- **Pages are built ahead of time.** Nothing in a render may read `window`, `document`, `matchMedia` or the current time. Read them in an effect, or set `ssr: false` on the route as `/onboard` does.
- **An address with a code in it** needs a line in `SHELL_PATHS` (`src/lib/legacy-paths.ts`).
- **Classes start wide.** Narrow with `max-lg:` and `max-md:`. The default `sm:`-style mobile-first breakpoints have other values here.
- **Colors are tokens.** A new one needs a dark value in `@theme` and a light value under `[data-look="light"]`.
- **Validation is ArkType**, not Zod.
- **Anything that tracks or stores needs consent.** Add it to `src/content/cookies.ts` and follow "Cookies" in the README. HyperDX has to start before OpenTelemetry, or it silently records nothing.
- **ArkType stays out of code that every page loads.** It adds about 125 kB compressed.
- **Telemetry is imported dynamically.** A static import of `@/telemetry` puts about 200 kB on every page.

## React versions

Other apps hoist React 18 to the repo root and this app has React 19. `noExternal` in `vite.config.ts` and `paths` in `tsconfig.json` keep them apart. "Objects are not valid as a React child" during a build means a package loaded the wrong one.

React stays on `~19.2` while the repo pins Bun 1.3.9. That Bun cannot parse the server code of React 19.3 ("Cannot find scope for the label"), so every page fails to build.

## Contracts with the rest of the repo

- `dist/index.html` and `dist/runtime-config.js` must exist. `scripts/selfhost-smoke.ts` parses the second, so keep its exact shape.
- `src/telemetry/posthog.ts` is read as text by `packages/envsync-api/tests/mock/audit-metadata-fanout.test.ts`.
- `apps/envsync-web/e2e/helpers/landing.ts` finds the sign-up and invite forms by label and heading. Change them together.

## Check

```bash
cd apps/envsync-landing
bun run typecheck && bun test src && bun run build
bunx wrangler dev   # redirects, invite shell and 404
```

Then look at the page at 320px, 768px and desktop, in both looks.
