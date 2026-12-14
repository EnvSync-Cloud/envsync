# DEV-158 — AI Gateway (Cut 14 Dec, Item 3)

Revival of closed PR #278 design with the cut's corrections: provider keys sealed in miniKMS
(never returned), standard EnvSync identities (machine/user) instead of broker session tokens,
https-only base URLs with SSRF guard + step-up host allowlist, per-project gateway scope,
per-model price table, denied rows, usage API + polished usage/gateway UI.

## Backend (packages/envsync-api)
1. `src/libs/db/migrations/045_ai_gateway.ts`
   - org_role: `use_ai_gateway`, `manage_ai_gateway` (admins/masters get both; manager gets use).
   - `ai_gateway` (id, org_id, app_id?, name, provider, base_url?, auth_group?,
     step_up_required, allowed_models jsonb, kms scope/key_version + ciphertext, key_hint,
     created_by, created_at, updated_at).
   - `ai_gateway_price` (gateway_id FK, model, input_per_million, output_per_million, unique(gateway,model)).
   - `ai_gateway_usage` (metadata only, no content columns: org, app?, env_type?, identity_type
     user|agent|machine, identity_id, identity_label, gateway_id, provider, model,
     input_tokens, output_tokens, latency_ms, status ok|denied|error, decision_reason?,
     estimated_cost, created_at).
   - `ai_gateway_host_allowlist` (org_id, host, created_by, created_at, unique(org,host)).
2. `src/types/db.d.ts` — table typings + BaseDatabase entries.
3. `src/services/role.service.ts` — permission union += use_ai_gateway, manage_ai_gateway.
4. `src/services/ai-gateway.service.ts` — CRUD; key sealed via KMSClient.encrypt(org,"ai-gateway",…),
   returned once on create only as input echo… NO: never returned at all; only `key_hint` (last 4).
   Base URL: https only; `assertSafeProviderUrl` unless host on org allowlist; allowlist add needs
   elevated token (STEP_UP_REQUIRED + stepUpAuthorizeUrl otherwise).
5. `src/services/ai-usage.service.ts` — recordUsage + raw list + totals + grouped
   (by=model|identity|project|day), sums must equal raw rows.
6. `src/services/ai-proxy.service.ts` — chatCompletions: resolve gateway (x-envsync-gateway header
   id/name, else sole gateway), check auth_group (role name match, admins bypass), step-up
   (elevated_until claim), project scope (service token app_id vs gateway app_id), model allowlist
   (else 403 model_not_allowed + denied row, nothing forwarded), forward with decrypted key via
   safeProviderFetch (allowlisted host: https + manual redirect), latency, token usage parse,
   cost from price table, usage row. Injectable fetch for tests.
7. `src/controllers/ai.controller.ts`, `src/routes/ai.route.ts`, register `ai` module in
   `src/modules/core-modules.ts` (mount /ai).
8. `src/middlewares/service-token-scope.middleware.ts` — allow `/api/ai/v1/chat/completions`
   (machine identity direct call).

## Frontend (apps/envsync-web)
9. `src/pages/AiGateways/` + `src/components/ai/gateway-form.tsx` — polished create dialog
   (provider select, model chips, base URL, project picker, price rows, step-up toggle, key once),
   gateway list table.
10. `src/pages/AiUsage/` + `src/components/ai/usage-log.tsx` — filters (model, identity, project,
    day grouping), grouped totals matching API, raw rows table.
11. `src/lib/app-routes.ts` (orgAiGatewaysPath /org/ai-gateways, orgAiUsagePath /org/ai-usage),
    `src/modules/core-modules.ts` (routes, nav, visibility), `src/lib/docs-links.ts`.

## Tests (packages/envsync-api/tests/mock/ai-gateway.test.ts)
- AC1 create: key accepted once, no key in any response, no key column in dump.
- AC2 project scope: 200 for own-project identity, 403 for the other.
- AC3 SSRF: 169.254.169.254 + private host rejected before outbound; allowlist after step-up works.
- AC4 proxy: mock provider sees key, caller sees none.
- AC5 model_not_allowed 403 + denied row, nothing forwarded.
- AC6 step-up: STEP_UP_REQUIRED + authorize_url until elevated_until claim present.
- AC7 usage row fields + no prompt content anywhere.
- AC8 grouped API: per model/identity/project/day sums == raw rows.

## Out (per cut)
Billing, spend limits, content logging, streaming, local-key sealing, local step-up grant.

Note: Agent Vault machine identities (Item 1a) are not in dev; callers use existing EnvSync
identities (service tokens = machine, sessions = user). Swap-in point is the auth layer.
