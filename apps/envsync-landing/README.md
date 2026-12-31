# EnvSync landing

The public site at `envsync.cloud`: the homepage, product and use case pages, pricing, and the pages where people sign up and accept invites. Hosted only. Self-host stacks do not run it; see [EDITIONING.md](../../EDITIONING.md).

Built with TanStack Start, React 19, Tailwind CSS 4 and ArkType. Bun runs every script. The build writes plain files, so there is no server in production.

## Develop

From the repo root:

```bash
bun install
bun run --filter envsync-landing dev
```

Open <http://localhost:8002>. The marketing pages need nothing else. The sign-up and invite pages call the API at `api.localhost:4000`.

## Scripts

Run these in `apps/envsync-landing`.

| Script              | What it does                                               |
| ------------------- | ---------------------------------------------------------- |
| `bun run dev`       | Dev server on port 8002                                    |
| `bun run build`     | Builds every page into `dist/`                             |
| `bun run preview`   | Serves `dist/`                                             |
| `bun run typecheck` | Checks types (`lint` is the same command, for CI)          |
| `bun test src`      | Unit tests                                                 |
| `bun run fmt`       | Formats with `bun fmt`, which needs Bun 1.4 or newer       |
| `bun run images`    | Redraws the app icons and the share image of every page    |
| `bun run deploy`    | Builds and deploys to Cloudflare                           |

`bun run preview` does not apply redirects. To check those, build and then run `bunx wrangler dev`.

## Where things are

| Path                      | What it holds                                                                   |
| ------------------------- | ------------------------------------------------------------------------------- |
| `src/routes`              | One file per address. `routeTree.gen.ts` is generated from it                   |
| `src/content`             | The words, prices and links. Most copy changes only touch this                  |
| `src/components/ui`       | Buttons, fields, tabs, icons                                                    |
| `src/components/drawings` | The logo, the robot, rings and glow                                             |
| `src/components/site`     | Header, footer, phone menu and 404                                              |
| `src/components/…`        | One folder per feature: home, product, use-case, dashboard, onboarding, cookies |
| `src/lib`                 | Logic without markup, with its tests next to it                                 |
| `src/styles/app.css`      | Every color, font and size, for both looks                                      |
| `src/telemetry`           | OpenTelemetry, HyperDX and PostHog. Loaded after the page                       |

[AGENTS.md](./AGENTS.md) says what may import what, and `src/layers.test.ts` checks it. [DESIGN.md](./DESIGN.md) covers how it should look and read.

## Add a page

1. Add its title, description and headline to `SEARCH_PAGES` in `src/content/search.ts`.
2. Add the route in `src/routes`, with a `head` made by `seo()`. Pages that should stay out of search use `hiddenSeo()`.
3. Add its path to `PAGE_PATHS` in `src/content/pages.ts`. Without this it works in development and is missing in production.
4. Run `bun run images` to draw its share image.
5. If it replaces an older address, add that to `src/lib/legacy-paths.ts`.

A new use case or product needs an entry in `src/content/use-cases.ts` or `products.ts`, a title in `search.ts`, and its demo in `src/components/nearby-parts.ts`.

## Lazy loading

The HTML of every page is complete. The code behind the parts lower down loads as they come near the screen, and telemetry waits until the browser is idle. Wrap a part with `nearby()` in `src/components/nearby-parts.ts`, and add it to the `preloadAll` in the loader of each route that shows it. Without that, the part is missing from the HTML.

## Cookies

Nothing below "Always" runs until the visitor allows it. They can accept or reject everything, or choose per service, and change it later under "Cookie choices" in the footer.

| Service                | Allowed      | What it leaves in the browser                            |
| ---------------------- | ------------ | -------------------------------------------------------- |
| EnvSync                | Always       | `envsync_consent` cookie, `envsync-look` in localStorage |
| PostHog                | With consent | `ph_*_posthog` cookie, and `ph_*` in browser storage     |
| HyperDX session replay | With consent | `__rum_sid` cookie                                       |
| OpenTelemetry          | With consent | Nothing. It sends page speed, clicks and errors          |

The choice is JSON in the `envsync_consent` cookie, kept for a year. Code outside React asks `isServiceAllowed()`. Changing the choice after a service has started reloads every open tab, because HyperDX and OpenTelemetry cannot be taken out of a running page. A PostHog opt-out leaves `__ph_opt_in_out_*` behind as its own record of the no.

To add a service, list it in `src/content/cookies.ts`, start it in `src/telemetry/index.ts`, and raise `CONSENT_VERSION` in `src/lib/consent.ts` so everyone is asked again.

The banner is based on [react-cookie-banner](https://github.com/vantezzen/react-cookie-banner). It keeps the choice in a cookie instead of localStorage, uses this site's own controls, and leaves out Google Consent Mode and the categories this site has no use for.

## Configuration

`public/runtime-config.js` is read before the app starts. A hosted build replaces it, working every address out from `VITE_API_BASE_URL`. A local API address leaves the file as it is.

| Variable               | Default                      |
| ---------------------- | ---------------------------- |
| `VITE_API_BASE_URL`    | `http://localhost:4000`      |
| `VITE_DOCS_URL`        | `https://docs.envsync.cloud` |
| `VITE_API_DOCS_URL`    | `{docs}/api`                 |
| `VITE_CONTACT_HREF`    | `mailto:team@envsync.cloud`  |
| `VITE_POSTHOG_KEY`     | Unset, so PostHog stays off  |
| `VITE_HYPERDX_API_KEY` | Unset                        |

They come from the root `.env`. Do not add a second one here.

## How it is served

Cloudflare serves `dist/`. The build adds `_redirects` for old addresses. Invite links hold a code, so no page can be built for them; they get `shell.html`, which reads the code in the browser. Anything else gets `404.html`.
