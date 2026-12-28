import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";

import { setAiProviderFetchForTests } from "@/services/ai-proxy.service";
import { PII_PLACEHOLDERS } from "@/services/pii-redactor";
import { getDB, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { resetVaultStore } from "../helpers/kms";
import { testRequest } from "../helpers/request";

const PROVIDER_KEY = "sk-provider-secret-158";
const PROMPT = "ping-prompt-policy";
const EMAIL = "ada@example.com";
const VISA = "4111111111111111";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: async (token: string) => {
		const elevated = token.startsWith("elevated-");
		const sub = (elevated ? token.slice("elevated-".length) : token).replace("test-token-", "");
		return { sub, iss: "http://localhost:8080", aud: "test" };
	},
}));

type Seen = { url: string; authorization: string; body: string };
let seen: Seen[] = [];

function mockUpstream(overrides: { status?: number; body?: Record<string, unknown> } = {}) {
	seen = [];
	setAiProviderFetchForTests(async (url, init) => {
		seen.push({
			url,
			authorization: new Headers(init?.headers).get("authorization") ?? "",
			body: String(init?.body ?? ""),
		});
		const body = overrides.body ?? {
			id: "chatcmpl-1",
			model: "gpt-test",
			choices: [{ message: { role: "assistant", content: "ok" } }],
			usage: { prompt_tokens: 1000, completion_tokens: 200 },
		};
		return new Response(JSON.stringify(body), {
			status: overrides.status ?? 200,
			headers: { "content-type": "application/json" },
		});
	});
}

let seed: SeedOrgResult;
let other: SeedOrgResult;

beforeAll(async () => {
	seed = await seedOrg({ orgName: "AI Policy Org" });
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
		have_api_access: true,
	});
	other = await seedOrg({ orgName: "AI Policy Other Org" });
	setupUserOrgTuples(other.masterUser.id, other.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
		have_api_access: true,
	});
});

afterEach(() => {
	setAiProviderFetchForTests(null);
	resetVaultStore();
	seen = [];
});

const GATEWAY_BODY = {
	name: "Policy Gateway",
	provider: "openai",
	base_url: "https://api.openai.com/v1",
	allowed_models: ["gpt-test", "gpt-mini"],
	auth_group: null,
	step_up_required: false,
	app_id: null,
	provider_key: PROVIDER_KEY,
	daily_spend_cap: 100,
	prices: [
		{ model: "gpt-test", input_per_million: 5, output_per_million: 15 },
		{ model: "gpt-mini", input_per_million: 1, output_per_million: 2 },
	],
};

async function createGateway(name: string, token = seed.masterUser.token) {
	const res = await testRequest("/api/ai/gateways", {
		method: "POST",
		token,
		body: { ...GATEWAY_BODY, name },
	});
	expect(res.status).toBe(201);
	return (await res.json<{ gateway: { id: string; name: string } }>()).gateway;
}

async function createPolicy(body: Record<string, unknown>, token = seed.masterUser.token) {
	return testRequest("/api/ai/policies", { method: "POST", token, body });
}

async function chatCall(options: {
	token: string;
	gateway: string;
	model?: string;
	content?: string;
}) {
	return testRequest("/api/ai/v1/chat/completions", {
		method: "POST",
		token: options.token,
		headers: { "x-envsync-gateway": options.gateway },
		body: {
			model: options.model ?? "gpt-test",
			messages: [{ role: "user", content: options.content ?? PROMPT }],
		},
	});
}

async function usageRecords(token = seed.masterUser.token) {
	const res = await testRequest("/api/ai/usage/records", { token });
	expect(res.status).toBe(200);
	return (await res.json<{ records: Array<Record<string, unknown>> }>()).records;
}

describe("AI gateway policies", () => {
	test("CRUD is org-scoped and writes require manage_ai_gateway", async () => {
		const gateway = await createGateway("CRUD Gateway");
		const created = await createPolicy({
			gateway_id: gateway.id,
			name: "Org engineering",
			description: "Cap engineering spend",
			source_scope: "all",
			group_budget_limit: 40,
			individual_budget_limit: 10,
			budget_reset_days: 30,
			group_token_limit: 50000,
			individual_token_limit: 5000,
			token_reset_days: 1,
			allowed_models: ["gpt-test"],
			pii_redaction_enabled: true,
			pii_redaction_mode: "redact",
			prompt_capture_enabled: true,
			prompt_capture_retention_days: 7,
		});
		expect(created.status).toBe(201);
		const policy = (await created.json<{ policy: Record<string, unknown> }>()).policy;
		expect(policy.name).toBe("Org engineering");
		expect(policy.org_id).toBe(seed.org.id);
		expect(policy.gateway_id).toBe(gateway.id);
		expect(policy.enabled).toBe(true);
		expect(policy.group_budget_limit).toBe("40.000000");
		expect(policy.individual_token_limit).toBe(5000);
		expect(policy.pii_redaction_mode).toBe("redact");

		const listed = await testRequest("/api/ai/policies", { token: seed.masterUser.token });
		expect(listed.status).toBe(200);
		const listBody = await listed.json<{ policies: Array<{ id: string; org_id: string }> }>();
		expect(listBody.policies.some(row => row.id === policy.id)).toBe(true);
		expect(listBody.policies.every(row => row.org_id === seed.org.id)).toBe(true);

		const filtered = await testRequest("/api/ai/policies", {
			token: seed.masterUser.token,
			query: { gateway_id: gateway.id },
		});
		expect(filtered.status).toBe(200);

		const patched = await testRequest(`/api/ai/policies/${policy.id}`, {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { enabled: false, name: "Org engineering paused" },
		});
		expect(patched.status).toBe(200);
		const patchedBody = await patched.json<{ policy: { enabled: boolean; name: string } }>();
		expect(patchedBody.policy.enabled).toBe(false);
		expect(patchedBody.policy.name).toBe("Org engineering paused");

		const otherList = await testRequest("/api/ai/policies", { token: other.masterUser.token });
		expect(otherList.status).toBe(200);
		expect(
			(await otherList.json<{ policies: Array<{ id: string }> }>()).policies.some(row => row.id === policy.id),
		).toBe(false);

		const steal = await testRequest(`/api/ai/policies/${policy.id}`, {
			method: "PATCH",
			token: other.masterUser.token,
			body: { enabled: true },
		});
		expect(steal.status).toBe(404);

		const stealDelete = await testRequest(`/api/ai/policies/${policy.id}`, {
			method: "DELETE",
			token: other.masterUser.token,
		});
		expect(stealDelete.status).toBe(404);

		const viewer = await seedUser(seed.org.id, seed.roles.viewer.id);
		const viewerList = await testRequest("/api/ai/policies", { token: viewer.token });
		expect(viewerList.status).toBe(403);

		const manager = await seedUser(seed.org.id, seed.roles.manager.id);
		const managerCreate = await createPolicy(
			{ gateway_id: gateway.id, name: "Manager must not write" },
			manager.token,
		);
		expect(managerCreate.status).toBe(403);
		const managerList = await testRequest("/api/ai/policies", { token: manager.token });
		expect(managerList.status).toBe(200);

		const removed = await testRequest(`/api/ai/policies/${policy.id}`, {
			method: "DELETE",
			token: seed.masterUser.token,
		});
		expect(removed.status).toBe(204);
		const after = await testRequest("/api/ai/policies", { token: seed.masterUser.token });
		expect(
			(await after.json<{ policies: Array<{ id: string }> }>()).policies.some(row => row.id === policy.id),
		).toBe(false);
	});

	test("rejects invalid inputs and a gateway from another org", async () => {
		const gateway = await createGateway("Validation Gateway");
		const otherGateway = await createGateway("Other Org Gateway", other.masterUser.token);

		const badScope = await createPolicy({
			gateway_id: gateway.id,
			name: "Bad scope",
			source_scope: "roles",
			source_ids: [],
		});
		expect(badScope.status).toBe(422);

		const badDays = await createPolicy({
			gateway_id: gateway.id,
			name: "Bad days",
			budget_reset_days: 0,
		});
		expect(badDays.status).toBe(422);

		const negative = await createPolicy({
			gateway_id: gateway.id,
			name: "Negative",
			group_token_limit: -1,
		});
		expect(negative.status).toBe(422);

		const foreign = await createPolicy({
			gateway_id: otherGateway.id,
			name: "Cross org",
		});
		expect(foreign.status).toBe(404);
	});

	test("policy model allowlist is 403 model_not_allowed and is never forwarded", async () => {
		mockUpstream();
		const gateway = await createGateway("Allowlist Gateway");
		const created = await createPolicy({
			gateway_id: gateway.id,
			name: "Mini only",
			allowed_models: ["gpt-mini"],
		});
		expect(created.status).toBe(201);

		const denied = await chatCall({ token: seed.masterUser.token, gateway: gateway.id, model: "gpt-test" });
		expect(denied.status).toBe(403);
		expect((await denied.json<{ code: string }>()).code).toBe("model_not_allowed");
		expect(seen.length).toBe(0);

		const allowed = await chatCall({ token: seed.masterUser.token, gateway: gateway.id, model: "gpt-mini" });
		expect(allowed.status).toBe(200);
		expect(seen.length).toBe(1);

		const records = await usageRecords();
		expect(records.some(row => row.decision_reason === "model_not_allowed" && row.status === "denied")).toBe(true);
	});

	test("token limit is 429 token_limit_exceeded", async () => {
		mockUpstream();
		const gateway = await createGateway("Token Limit Gateway");
		const created = await createPolicy({
			gateway_id: gateway.id,
			name: "Tight tokens",
			individual_token_limit: 1000,
			token_reset_days: 1,
		});
		expect(created.status).toBe(201);

		const first = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(first.status).toBe(200);
		expect(seen.length).toBe(1);

		const second = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(second.status).toBe(429);
		expect((await second.json<{ code: string }>()).code).toBe("token_limit_exceeded");
		expect(seen.length).toBe(1);

		const records = await usageRecords();
		const denied = records.find(
			row => row.gateway_id === gateway.id && row.decision_reason === "token_limit_exceeded",
		);
		expect(denied?.status).toBe("denied");
	});

	test("budget limit is 429 budget_limit_exceeded", async () => {
		mockUpstream();
		const gateway = await createGateway("Budget Limit Gateway");
		const created = await createPolicy({
			gateway_id: gateway.id,
			name: "Tight budget",
			group_budget_limit: 0.001,
			budget_reset_days: 30,
		});
		expect(created.status).toBe(201);

		const first = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(first.status).toBe(200);
		expect(seen.length).toBe(1);

		const second = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(second.status).toBe(429);
		expect((await second.json<{ code: string }>()).code).toBe("budget_limit_exceeded");
		expect(seen.length).toBe(1);

		const records = await usageRecords();
		expect(
			records.some(
				row => row.gateway_id === gateway.id && row.decision_reason === "budget_limit_exceeded" && row.status === "denied",
			),
		).toBe(true);
	});

	test("PII redact mode replaces matches before upstream; block mode is 400", async () => {
		mockUpstream();
		const gateway = await createGateway("PII Gateway");
		const redactPolicy = await createPolicy({
			gateway_id: gateway.id,
			name: "Redact PII",
			pii_redaction_enabled: true,
			pii_redaction_mode: "redact",
		});
		expect(redactPolicy.status).toBe(201);

		const redacted = await chatCall({
			token: seed.masterUser.token,
			gateway: gateway.id,
			content: `hello ${EMAIL} card ${VISA}`,
		});
		expect(redacted.status).toBe(200);
		expect(seen.length).toBe(1);
		expect(seen[0]?.body.includes(EMAIL)).toBe(false);
		expect(seen[0]?.body.includes(VISA)).toBe(false);
		expect(seen[0]?.body).toContain(PII_PLACEHOLDERS.email);
		expect(seen[0]?.body).toContain(PII_PLACEHOLDERS.card);

		await testRequest(`/api/ai/policies/${(await redactPolicy.json<{ policy: { id: string } }>()).policy.id}`, {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { enabled: false },
		});

		const blockPolicy = await createPolicy({
			gateway_id: gateway.id,
			name: "Block PII",
			pii_redaction_enabled: true,
			pii_redaction_mode: "block",
		});
		expect(blockPolicy.status).toBe(201);
		seen = [];
		mockUpstream();
		const blocked = await chatCall({
			token: seed.masterUser.token,
			gateway: gateway.id,
			content: `hello ${EMAIL}`,
		});
		expect(blocked.status).toBe(400);
		expect((await blocked.json<{ code: string }>()).code).toBe("pii_detected");
		expect(seen.length).toBe(0);
		const records = await usageRecords();
		expect(records.some(row => row.decision_reason === "pii_detected" && row.status === "denied")).toBe(true);
	});

	test("prompt capture stores the redacted prompt and never raw PII", async () => {
		mockUpstream({
			body: {
				id: "chatcmpl-cap",
				choices: [{ message: { role: "assistant", content: `reply to ${EMAIL}` } }],
				usage: { prompt_tokens: 10, completion_tokens: 4 },
			},
		});
		const gateway = await createGateway("Capture Gateway");
		const created = await createPolicy({
			gateway_id: gateway.id,
			name: "Capture redacted",
			pii_redaction_enabled: true,
			pii_redaction_mode: "redact",
			prompt_capture_enabled: true,
			prompt_capture_retention_days: 30,
		});
		expect(created.status).toBe(201);
		const policy = (await created.json<{ policy: { id: string } }>()).policy;

		const call = await chatCall({
			token: seed.masterUser.token,
			gateway: gateway.id,
			content: `ask ${EMAIL}`,
		});
		expect(call.status).toBe(200);

		const captures = await testRequest(`/api/ai/policies/${policy.id}/captures`, {
			token: seed.masterUser.token,
		});
		expect(captures.status).toBe(200);
		const body = await captures.json<{ captures: Array<{ prompt_text: string; response_summary: string | null }> }>();
		expect(body.captures.length).toBeGreaterThan(0);
		const row = body.captures[0];
		expect(row?.prompt_text).toContain(PII_PLACEHOLDERS.email);
		expect(row?.prompt_text.includes(EMAIL)).toBe(false);
		expect(row?.response_summary ?? "").toContain(PII_PLACEHOLDERS.email);
		expect((row?.response_summary ?? "").includes(EMAIL)).toBe(false);

		const db = await getDB();
		const stored = await db.selectFrom("ai_gateway_prompt_capture").selectAll().execute();
		expect(JSON.stringify(stored).includes(EMAIL)).toBe(false);
		const usage = await db.selectFrom("ai_gateway_usage").selectAll().execute();
		expect(JSON.stringify(usage).includes("ask ada@")).toBe(false);

		const viewer = await seedUser(seed.org.id, seed.roles.viewer.id);
		const hidden = await testRequest(`/api/ai/policies/${policy.id}/captures`, { token: viewer.token });
		expect(hidden.status).toBe(403);
	});

	test("role-scoped policies match only that role and group spend stays in-role", async () => {
		mockUpstream();
		const gateway = await createGateway("Role Scope Gateway");
		const manager = await seedUser(seed.org.id, seed.roles.manager.id);
		const tokenPolicy = await createPolicy({
			gateway_id: gateway.id,
			name: "Master tokens",
			source_scope: "roles",
			source_ids: [seed.roles.master.id],
			individual_token_limit: 1000,
			token_reset_days: 1,
		});
		expect(tokenPolicy.status).toBe(201);

		const first = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(first.status).toBe(200);
		const second = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(second.status).toBe(429);
		expect((await second.json<{ code: string }>()).code).toBe("token_limit_exceeded");

		seen = [];
		mockUpstream();
		const managerFirst = await chatCall({ token: manager.token, gateway: gateway.id });
		expect(managerFirst.status).toBe(200);
		const managerSecond = await chatCall({ token: manager.token, gateway: gateway.id });
		expect(managerSecond.status).toBe(200);

		const budgetGateway = await createGateway("Role Group Budget Gateway");
		const budgetPolicy = await createPolicy({
			gateway_id: budgetGateway.id,
			name: "Master group budget",
			source_scope: "roles",
			source_ids: [seed.roles.master.id],
			group_budget_limit: 0.001,
			budget_reset_days: 30,
		});
		expect(budgetPolicy.status).toBe(201);
		seen = [];
		mockUpstream();
		const managerSpend = await chatCall({ token: manager.token, gateway: budgetGateway.id });
		expect(managerSpend.status).toBe(200);
		const masterSpend = await chatCall({ token: seed.masterUser.token, gateway: budgetGateway.id });
		expect(masterSpend.status).toBe(200);
		const masterOver = await chatCall({ token: seed.masterUser.token, gateway: budgetGateway.id });
		expect(masterOver.status).toBe(429);
		expect((await masterOver.json<{ code: string }>()).code).toBe("budget_limit_exceeded");
	});

	test("disabled policies do not enforce and the most restrictive matching limit wins", async () => {
		mockUpstream();
		const gateway = await createGateway("Merge Gateway");
		const loose = await createPolicy({
			gateway_id: gateway.id,
			name: "Loose tokens",
			individual_token_limit: 1_000_000,
			token_reset_days: 1,
		});
		const tight = await createPolicy({
			gateway_id: gateway.id,
			name: "Tight tokens merge",
			individual_token_limit: 1000,
			token_reset_days: 1,
		});
		expect(loose.status).toBe(201);
		expect(tight.status).toBe(201);

		const first = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(first.status).toBe(200);
		const second = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(second.status).toBe(429);

		const tightId = (await tight.json<{ policy: { id: string } }>()).policy.id;
		await testRequest(`/api/ai/policies/${tightId}`, {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { enabled: false },
		});
		seen = [];
		mockUpstream();
		const afterDisable = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(afterDisable.status).toBe(200);
	});
});
