# EnvSync Dashboard

TanStack Start (React 19, Vite 8) on Bun, rendered on the server. The browser talks only to this app's own server. That server holds the person's session and is the only thing that calls the EnvSync API.

```
browser ── HttpOnly session cookie ──► this app (Bun) ── DPoP token ──► EnvSync API
                                          └── encrypted sessions in Redis
```

## Where things are

| Path | What it holds |
| --- | --- |
| `server.ts` | The Bun server: static files, `/healthz`, then the app |
| `src/routes/open`, `src/routes/app` | Pages outside and inside the dashboard. Enterprise pages come from `packages/envsync-enterprise-web/src/routes` |
| `src/data/*.functions.ts` | Server functions. The only way a page gets or changes anything |
| `src/server/*.server.ts` | Sessions, sign-in, the API client. The build refuses to put these in the browser |
| `src/components/ui` | The interface kit. Look here before building anything |
| `src/components/<area>` | Parts of one area's pages |
| `src/lib` | Rules and helpers without markup |
| `src/styles/design.css` | The design's own classes. Use them before adding a class |

## Rules

- **The API is called on the server only.** Use `api` (the generated client) or `apiJson` from `@/server/api.server`, inside a server function. `src/server/boundary.test.ts` fails when browser code reaches for the API.
- **Secret values never come with a page.** Loaders strip them. Someone who presses Show or Copy gets one value through a `POST` server function (`SecretValue`, `copyLater`), and it isn't stored anywhere. Any element that shows one has the class `hdx-mask`, which session replay blanks.
- **Check the API's controller, not only the SDK's types.** The generated types promise fields that aren't sent.
- **Loaders replace a data cache.** Read in `loader`, change through `useAct()`, which reloads the page's data and shows what went wrong. It resolves to `false` on failure, and that keeps a dialog open.
- **Three states for every page.** Loading: `staticData` keeps the page's `title`, its fixed `note` and its toolbar (`waiting`, built from `components/ui/waiting-tools.tsx`) in place while the default skeleton shows. Empty: `Empty`, with a `sketch` for a page nobody has used and an `icon` for a filter without matches. Failed: the default error component names the page.
- **`accessOf` decides what to show, the API decides what is allowed.** Pass `allowed` to `Page`.
- **Don't wait for slow extras.** Return the promise from the loader without `await`, and read it with `use()` inside `Suspense`.
- **`zone.js` can't come back.** It replaces `Promise`, and every server function call with data then arrives empty.
- Dates, counts and names: `src/lib/format.ts`. Render dates with `Time`, since the server doesn't know the visitor's time zone.

## Addresses

Every page inside the dashboard has the organization's slug in front (`/acme/projects`). The router takes it off and puts it back (`src/lib/org-address.ts`), so routes, links and `useLocation` work with `/projects`. Only `window.location` and `publicHref` have the slug.

- `routes/app.tsx` puts the session in the organization the address names before any loader runs. An address without a slug moves to the one with it.
- Going to another organization is a new document (`leave`), never `navigate`. What was loaded for one must not show up in the other.
- A new first part of an address, such as `/reports`, has to be reserved in `org-address.ts` and in the API's `reserved-slugs.ts`. `org-address.test.ts` fails until it is. An organization may already have that slug: `bun run packages/envsync-api/scripts/cli.ts list-reserved-slugs` lists those, and they keep the addresses without a slug.

## Adding a page

1. `src/routes/app/<path>.tsx` with `staticData: { title }`, a `loader` and a component that returns `Page`. `projects/$projectId/environments.tsx` is a good one to copy.
2. Its server functions in `src/data/<area>.functions.ts`. Send the browser only the fields the page shows, in this app's own words (`isProtected`, not `is_protected`).
3. A line in `src/lib/nav.ts`, or in `modules.ts` for an enterprise page.

## Commands

```bash
bun run dev               # port 8001, settings from the repo's .env
bun run typecheck && bun run test && bun run lint
bun run build:enterprise  # or build:oss, build:hosted
bun run start             # serves dist/
```

Settings are read when the server starts, not when it is built: `API_URL`, `API_INTERNAL_URL`, `DASHBOARD_URL`, `ATRIUM_ISSUER`, `REDIS_URL`, `WEB_SESSION_SECRET` (32 characters or more, and the same for every copy of the server). A hosted install also sets `ENVSYNC_DEPLOYMENT_MODE=hosted` and `LANDING_PAGE_URL`. `POSTHOG_KEY`, `POSTHOG_HOST`, `HYPERDX_API_KEY` and `HYPERDX_URL` turn on analytics and tracing. `src/server/env.server.ts` reads them all.

`docker/web.Dockerfile` makes the image from a finished Bun build (`build`, `build:oss`, `build:enterprise`, or `build:hosted`). That build writes `dist/standalone/server.js`, a Bun bundle of `server.ts` with no `node_modules`. The container keeps nothing: sessions are in Redis.

`bun run build:cf` is the other build. It runs Vite under Node with `CLOUDFLARE_BUILD=1` and `@cloudflare/vite-plugin`. The Worker reads the same settings. Leave `REDIS_URL` unset: Workers cannot open Bun's Redis client. A session is stored in the `SESSION_STORE` Durable Object (`SessionStoreDO`), so it is shared across isolates. `WEB_SESSION_SECRET` is a Worker secret, not a var in `wrangler.jsonc`. `.github/workflows/deploy-fe.yaml` can publish this Worker and open a pull-request preview. Both stay off until the repository variables `ENVSYNC_WEB_WORKERS_DEPLOY` and `ENVSYNC_WEB_WORKERS_PREVIEW` are `true`. The Worker config does not attach `app.envsync.cloud`.

UI tests: the `ui-e2e` skill. Module and edition rules: the `web-modules` skill.
