---
name: ui-e2e
description: Playwright UI E2E harness for the dashboard and landing. Use when writing or running UI specs, seeding orgs/users, debugging login or suite failures, or changing harness scripts.
---

# UI E2E

Harness lives in `apps/envsync-web/e2e/` (`specs/`, `fixtures/`, `helpers/`), driven by `scripts/ui-run.ts`, `ui-seed.ts`, `ui-login.ts`, `mailpit-check.ts`.

## Suites

In `apps/envsync-web`: `ui:smoke`, `ui:landing:smoke`, `ui:journey:onboarding`, `ui:journey:collaboration`, `ui:features`, `ui:permissions`, `ui:regression`, `ui:full`, `ui:nightly`. Debug with `ui:debug` (Playwright UI), or watch it slowly in a window with `ui:smoke:manual`. Pick the cheapest suite that covers the change.

## Environment

- `bun run e2e-setup {init|reset|cleanup}` from the repo root manages docker services and the e2e database. CI uses `reset`, then builds the **merged UI E2E env** (layered `.env.ui-e2e`-style env, not just the root `.env`).
- Seeding: `bun run packages/envsync-api/scripts/cli.ts bootstrap-ui-harness --org-slug ... --org-name ...` plus `ui:seed`.
- CI determinism: `ENVSYNC_UI_REQUIRE_FRESH_LOGIN=1`, `ENVSYNC_UI_WORKERS=1`.
- Signing in: `ui:login:master`, `ui:login:all`. The API hands out a development session (`ATRIUM_E2E_CLIENT_ID`), and `helpers/auth.ts` gives it to the dashboard through `/api/session/company`, the way a company sign-in does. Without one, it fills in the sign-in service's own pages.
- `ENVSYNC_UI_BROWSER_PATH` uses a Chromium you already have.
- Mail lands in Mailpit (`ui:mailpit:check`). The journeys also need the landing site on port 8002.

## Helpers

| Helper | Use |
| --- | --- |
| `visit(page, path, title)` | Opens a page and waits for `html[data-ready]`. A click before that is lost |
| `askApi`, `storedValue` | Asks the API what is stored. The dashboard's calls happen on its server, so a test can't watch them in the browser |
| `serverOnly` (automatic) | Fails a test whose page reached for the API |
| `credentialFactory`, `roleFactory` | A context for someone else. Sign out only in one made for it, because sessions are shared between tests |
| `options`, `pickOption`, `choose` | Closed lists stay in the page, so plain `getByRole("option")` finds the wrong one |
| `dialog(page)` | The open dialog. Messages in the corner have the same role |

## Rules

- `uiPaths` leave out the organization's slug, and the dashboard adds it. Match the end of an address, not all of it.
- A test that opens another organization goes back to the first one before it ends. New sessions open in the one used last.
- Specs assert user-visible behavior (navigation, permissions, data lifecycle) — never source text or wiring.
- Don't fall back to another account or skip a step when something is missing. The test then passes without testing anything.
- Keep suites ordered by cost and don't run broader than needed: smoke → journeys → features/permissions → regression → full/nightly.
- API-side behavior gets mock/E2E tests in `envsync-api` instead (`api-testing` skill).
