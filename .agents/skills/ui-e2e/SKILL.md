---
name: ui-e2e
description: Playwright UI E2E harness for the dashboard and landing. Use when writing or running UI specs, seeding orgs/users, debugging login or suite failures, or changing harness scripts.
---

# UI E2E

Harness lives in `apps/envsync-web/e2e/` (`specs/`, `fixtures/`, `helpers/`), driven by `scripts/ui-run.ts`, `ui-seed.ts`, `ui-login.ts`, `mailpit-check.ts`, `manual-ui-smoke.ts`.

## Suites

In `apps/envsync-web`: `ui:smoke`, `ui:landing:smoke`, `ui:journey:onboarding`, `ui:journey:collaboration`, `ui:features`, `ui:permissions`, `ui:regression`, `ui:full`, `ui:nightly`. Debug with `ui:debug` (Playwright UI). Pick the cheapest suite that covers the change.

## Environment

- `bun run e2e-setup {init|reset|cleanup}` from the repo root manages docker services and the e2e database. CI uses `reset`, then builds the **merged UI E2E env** (layered `.env.ui-e2e`-style env, not just the root `.env`).
- Seeding: `bun run packages/envsync-api/scripts/cli.ts bootstrap-ui-harness --org-slug ... --org-name ...` plus `ui:seed`.
- CI determinism: `ENVSYNC_UI_REQUIRE_FRESH_LOGIN=1`, `ENVSYNC_UI_WORKERS=1`.
- Login helpers: `ui:login:master`, `ui:login:all` (production sign-in is an email code; Mailpit receives it — `ui:mailpit:check`).

## Rules

- Specs assert user-visible behavior (navigation, permissions, data lifecycle) — never source text or wiring.
- Keep suites ordered by cost and don't run broader than needed: smoke → journeys → features/permissions → regression → full/nightly.
- API-side behavior gets mock/E2E tests in `envsync-api` instead (`api-testing` skill).
