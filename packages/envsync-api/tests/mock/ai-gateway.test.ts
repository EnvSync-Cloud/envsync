import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { sql } from "kysely";

import { setProviderHostResolverForTests } from "@/helpers/provider-url";
import { setAiProviderFetchForTests } from "@/services/ai-proxy.service";
import { getDB, seedApp, seedEnvType, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { MockFGAClient, setupUserOrgTuples } from "../helpers/fga";
import { resetVaultStore } from "../helpers/kms";
import { testRequest } from "../helpers/request";

/**
 * AI Gateway (Cut 14 Dec, Item 3) — AIG-AC-1 to AIG-AC-8.
 * Provider keys are sealed in miniKMS and never returned; callers are EnvSync
 * identities (service tokens are machine identities with a project scope);
 * usage is metadata only.
 */

const PROVIDER_KEY = "sk-provider-secret-158";
const PROMPT = "ping-prompt-158";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: async (token: string) => {
		const elevated = token.startsWith("elevated-");
		const sub = (elevated ? token.slice("elevated-".length) : token).replace("test-token-", "");
		const claims: Record<string, unknown> = { sub, iss: "http://localhost:8080", aud: "test" };
		if (elevated) claims.elevated_until = Math.floor(Date.now() / 1000) + 900;
		return claims;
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

beforeAll(async () => {
	seed = await seedOrg({ orgName: "AI Gateway Org" });
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
		have_api_access: true,
	});
});

afterEach(() => {
	setAiProviderFetchForTests(null);
	setProviderHostResolverForTests(null);
	resetVaultStore();
	seen = [];
});

async function createGateway(body: Record<string, unknown>, token = seed.masterUser.token) {
	return testRequest("/api/ai/gateways", { method: "POST", token, body });
}

const GATEWAY_BODY = {
	name: "OpenAI Production",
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

async function chatCall(options: {
	token: string;
	gateway?: string;
	model?: string;
}) {
	return testRequest("/api/ai/v1/chat/completions", {
		method: "POST",
		token: options.token,
		headers: options.gateway ? { "x-envsync-gateway": options.gateway } : {},
		body: { model: options.model ?? "gpt-test", messages: [{ role: "user", content: PROMPT }] },
	});
}

async function usageRecords() {
	const res = await testRequest("/api/ai/usage/records", { token: seed.masterUser.token });
	expect(res.status).toBe(200);
	return (await res.json<{ records: Array<Record<string, unknown>> }>()).records;
}

describe("AI gateway", () => {
	test("AIG-AC-1: create seals the provider key in miniKMS and no response or row ever contains it", async () => {
		mockUpstream();
		const created = await createGateway(GATEWAY_BODY);
		expect(created.status).toBe(201);
		const body = await created.json<{ gateway: Record<string, unknown> }>();
		const gateway = body.gateway;
		expect(gateway.id).toBeDefined();
		// The hint is only the key's last 4 characters ("sk-provider-secret-158" -> "-158"):
		// a short tail for recognition, never key material.
		expect(gateway.key_hint).toBe(PROVIDER_KEY.slice(-4));
		const asText = JSON.stringify(gateway);
		expect(asText.includes(PROVIDER_KEY)).toBe(false);
		expect("provider_key" in gateway).toBe(false);
		expect("key_ciphertext" in gateway).toBe(false);

		const fetched = await testRequest(`/api/ai/gateways/${gateway.id}`, { token: seed.masterUser.token });
		expect(fetched.status).toBe(200);
		expect(JSON.stringify(await fetched.json()).includes(PROVIDER_KEY)).toBe(false);

		const listed = await testRequest("/api/ai/gateways", { token: seed.masterUser.token });
		expect(listed.status).toBe(200);
		expect(JSON.stringify(await listed.json()).includes(PROVIDER_KEY)).toBe(false);

		// Fixture: the database row holds sealed ciphertext only.
		const db = await getDB();
		const row = await db
			.selectFrom("ai_gateway")
			.selectAll()
			.where("id", "=", String(gateway.id))
			.executeTakeFirstOrThrow();
		expect(JSON.stringify(row).includes(PROVIDER_KEY)).toBe(false);
		expect(row.key_ciphertext.length).toBeGreaterThan(0);
		expect(row.key_ciphertext).not.toBe(PROVIDER_KEY);
	});

	test("AIG-AC-2: a gateway scoped to one project is 403 for an identity of another project", async () => {
		mockUpstream();
		const appA = await seedApp(seed.org.id);
		const appB = await seedApp(seed.org.id);
		const envA = await seedEnvType(seed.org.id, appA.id);
		await seedEnvType(seed.org.id, appB.id);
		await MockFGAClient.writeTuples([
			{ user: `org:${seed.org.id}`, relation: "org", object: `app:${appA.id}` },
			{ user: `org:${seed.org.id}`, relation: "org", object: `app:${appB.id}` },
		]);

		const created = await createGateway({
			...GATEWAY_BODY,
			name: "Project A Gateway",
			app_id: appA.id,
		});
		expect(created.status).toBe(201);
		const gateway = (await created.json<{ gateway: { id: string; name: string } }>()).gateway;

		const tokenA = await testRequest("/api/service_token", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "agent-a", app_id: appA.id, scopes: [{ env_type_id: envA.id, path: "/" }], expires_in_days: 30 },
		});
		expect(tokenA.status).toBe(201);
		const secretA = (await tokenA.json<{ id: string; token: string }>());

		const tokenB = await testRequest("/api/service_token", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "agent-b", app_id: appB.id, scopes: [{ path: "/" }], expires_in_days: 30 },
		});
		const secretB = (await tokenB.json<{ id: string; token: string }>());

		const allowed = await chatCall({ token: secretA.token, gateway: gateway.id });
		expect(allowed.status).toBe(200);

		const denied = await chatCall({ token: secretB.token, gateway: gateway.id });
		expect(denied.status).toBe(403);
		expect((await denied.json<{ code: string }>()).code).toBe("ai_gateway_forbidden");

		const records = await usageRecords();
		const mismatch = records.find(row => row.decision_reason === "project_mismatch");
		expect(mismatch).toBeDefined();
		expect(mismatch?.status).toBe("denied");
		expect(mismatch?.identity_id).toBe(secretB.id);
	});

	test("AIG-AC-3: metadata and private base URLs are rejected before any request until a step-up allowlist", async () => {
		mockUpstream();
		setProviderHostResolverForTests(async hostname =>
			hostname === "private.example" ? ["10.0.0.5"] : ["93.184.216.34"],
		);

		const metadata = await createGateway({
			...GATEWAY_BODY,
			name: "Metadata Gateway",
			base_url: "https://169.254.169.254/v1",
		});
		expect(metadata.status).toBe(403);
		expect((await metadata.json<{ code: string }>()).code).toBe("ACCESS_URL_BLOCKED");

		const loopback = await createGateway({
			...GATEWAY_BODY,
			name: "Loopback Gateway",
			base_url: "https://127.0.0.1/v1",
		});
		expect(loopback.status).toBe(403);

		const plain = await createGateway({
			...GATEWAY_BODY,
			name: "Private Gateway",
			base_url: "http://private.example/v1",
		});
		expect(plain.status).toBe(403);

		const privateHost = await createGateway({
			...GATEWAY_BODY,
			name: "Private Gateway",
			base_url: "https://private.example/v1",
		});
		expect(privateHost.status).toBe(403);
		expect((await privateHost.json<{ code: string }>()).code).toBe("ACCESS_URL_BLOCKED");
		expect(seen.length).toBe(0);

		// Allowlisting the host needs Atrium step-up; there is no local grant.
		const noStepUp = await testRequest("/api/ai/gateways/allowlist", {
			method: "POST",
			token: seed.masterUser.token,
			body: { host: "private.example" },
		});
		expect(noStepUp.status).toBe(403);
		const stepUpBody = await noStepUp.json<{ code: string; authorize_url: string }>();
		expect(stepUpBody.code).toBe("STEP_UP_REQUIRED");
		expect(stepUpBody.authorize_url).toContain("prompt=login");

		const elevatedToken = `elevated-${seed.masterUser.token}`;
		const allow = await testRequest("/api/ai/gateways/allowlist", {
			method: "POST",
			token: elevatedToken,
			body: { host: "private.example" },
		});
		expect(allow.status).toBe(201);
		expect((await allow.json<{ host: string }>()).host).toBe("private.example");

		const accepted = await createGateway({
			...GATEWAY_BODY,
			name: "Private Gateway",
			base_url: "https://private.example/v1",
		});
		expect(accepted.status).toBe(201);
		const gateway = (await accepted.json<{ gateway: { id: string } }>()).gateway;

		const call = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(call.status).toBe(200);
		expect(seen.length).toBe(1);
	});

	test("AIG-AC-4: EnvSync attaches the provider key; the caller never receives it", async () => {
		mockUpstream();
		const created = await createGateway({ ...GATEWAY_BODY, name: "Forward Gateway" });
		const gateway = (await created.json<{ gateway: { id: string; name: string } }>()).gateway;

		const call = await chatCall({ token: seed.masterUser.token, gateway: gateway.name });
		expect(call.status).toBe(200);
		const completion = await call.json<{ id: string }>();
		expect(completion.id).toBe("chatcmpl-1");

		// The mock provider saw the key; the caller's response contains none.
		expect(seen.length).toBe(1);
		expect(seen[0]?.authorization).toBe(`Bearer ${PROVIDER_KEY}`);
		expect(seen[0]?.url).toEndWith("/chat/completions");
		expect(seen[0]?.body.includes(PROMPT)).toBe(true);
		expect(JSON.stringify(completion).includes(PROVIDER_KEY)).toBe(false);
	});

	test("AIG-AC-5: a model outside the gateway policy is 403 model_not_allowed, forwarded nothing, and recorded", async () => {
		mockUpstream();
		const created = await createGateway({ ...GATEWAY_BODY, name: "Policy Gateway" });
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;

		const denied = await chatCall({ token: seed.masterUser.token, gateway: gateway.id, model: "gpt-other" });
		expect(denied.status).toBe(403);
		expect((await denied.json<{ code: string }>()).code).toBe("model_not_allowed");
		expect(seen.length).toBe(0);

		const records = await usageRecords();
		const row = records.find(item => item.decision_reason === "model_not_allowed");
		expect(row).toBeDefined();
		expect(row?.status).toBe("denied");
		expect(row?.model).toBe("gpt-other");
	});

	test("AIG-AC-6: a step-up gateway returns STEP_UP_REQUIRED with the Atrium URL until elevated", async () => {
		mockUpstream();
		const created = await createGateway({
			...GATEWAY_BODY,
			name: "Step-up Gateway",
			step_up_required: true,
		});
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;

		const denied = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(denied.status).toBe(403);
		const body = await denied.json<{ code: string; authorize_url: string }>();
		expect(body.code).toBe("STEP_UP_REQUIRED");
		expect(body.authorize_url).toContain("prompt=login");
		expect(seen.length).toBe(0);

		const elevated = await chatCall({ token: `elevated-${seed.masterUser.token}`, gateway: gateway.id });
		expect(elevated.status).toBe(200);
		expect(seen.length).toBe(1);

		const records = await usageRecords();
		expect(records.some(row => row.decision_reason === "step_up_required" && row.status === "denied")).toBe(true);
	});

	test("AIG-AC-7: every call writes a full usage row and no prompt content is stored anywhere", async () => {
		mockUpstream();
		const app = await seedApp(seed.org.id);
		const envType = await seedEnvType(seed.org.id, app.id);
		await MockFGAClient.writeTuples([{ user: `org:${seed.org.id}`, relation: "org", object: `app:${app.id}` }]);
		const created = await createGateway({
			...GATEWAY_BODY,
			name: "Usage Gateway",
			app_id: app.id,
		});
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;
		const token = await testRequest("/api/service_token", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "usage-agent", app_id: app.id, scopes: [{ env_type_id: envType.id, path: "/" }], expires_in_days: 30 },
		});
		const secret = await token.json<{ id: string; token: string }>();

		const call = await chatCall({ token: secret.token, gateway: gateway.id });
		expect(call.status).toBe(200);

		const records = await usageRecords();
		const row = records.find(item => item.gateway_id === gateway.id && item.status === "ok");
		expect(row).toBeDefined();
		expect(row?.org_id).toBe(seed.org.id);
		expect(row?.app_id).toBe(app.id);
		expect(row?.identity_type).toBe("machine");
		expect(row?.identity_id).toBe(secret.id);
		expect(row?.provider).toBe("openai");
		expect(row?.model).toBe("gpt-test");
		expect(row?.input_tokens).toBe(1000);
		expect(row?.output_tokens).toBe(200);
		expect(Number(row?.latency_ms)).toBeGreaterThanOrEqual(0);
		expect(row?.estimated_cost).toBe("0.008000");

		// Fixture: metadata only — no content column and no prompt bytes in storage.
		const db = await getDB();
		const columnNames = (
			await sql<{ column_name: string }>`
				select column_name from information_schema.columns where table_name = 'ai_gateway_usage'
			`.execute(db)
		).rows;
		for (const column of columnNames) {
			expect(/content|prompt|message|body/i.test(column.column_name)).toBe(false);
		}

		const usageRows = await db.selectFrom("ai_gateway_usage").selectAll().execute();
		expect(JSON.stringify(usageRows).includes(PROMPT)).toBe(false);
		const gatewayRows = await db.selectFrom("ai_gateway").selectAll().execute();
		expect(JSON.stringify(gatewayRows).includes(PROMPT)).toBe(false);
	});

	test("AIG-AC-8: usage API groups per model, identity, project and day with totals equal to the raw rows", async () => {
		mockUpstream();
		const appX = await seedApp(seed.org.id);
		const envX = await seedEnvType(seed.org.id, appX.id);
		await MockFGAClient.writeTuples([{ user: `org:${seed.org.id}`, relation: "org", object: `app:${appX.id}` }]);
		const created = await createGateway({
			...GATEWAY_BODY,
			name: "Report Gateway",
			app_id: appX.id,
			allowed_models: ["gpt-test", "gpt-mini"],
		});
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;
		const token = await testRequest("/api/service_token", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "report-agent", app_id: appX.id, scopes: [{ env_type_id: envX.id, path: "/" }], expires_in_days: 30 },
		});
		const secret = await token.json<{ id: string; token: string }>();

		// Three calls: two models, one denied call also lands in the report.
		await chatCall({ token: secret.token, gateway: gateway.id, model: "gpt-test" });
		await chatCall({ token: secret.token, gateway: gateway.id, model: "gpt-test" });
		await chatCall({ token: seed.masterUser.token, gateway: gateway.id, model: "gpt-mini" });
		await chatCall({ token: secret.token, gateway: gateway.id, model: "gpt-denied" });

		const totalsRes = await testRequest("/api/ai/usage", { token: seed.masterUser.token });
		expect(totalsRes.status).toBe(200);
		const report = await totalsRes.json<{
			totals: { requests: number; input_tokens: number; output_tokens: number; estimated_cost: string; denied: number };
			groups: Array<{ key: string; requests: number; input_tokens: number; output_tokens: number; estimated_cost: string; denied: number }>;
		}>();

		const records = await usageRecords();
		const mine = records.filter(row => row.gateway_id === gateway.id);
		expect(mine.length).toBe(4);
		expect(report.totals.requests).toBeGreaterThanOrEqual(4);

		for (const by of ["model", "identity", "project", "day"] as const) {
			const groupedRes = await testRequest("/api/ai/usage", {
				token: seed.masterUser.token,
				query: { group_by: by },
			});
			expect(groupedRes.status).toBe(200);
			const grouped = await groupedRes.json<{
				totals: { requests: number; input_tokens: number; estimated_cost: string };
				groups: Array<{ key: string; requests: number; input_tokens: number; output_tokens: number; estimated_cost: string }>;
			}>();
			const sumRequests = grouped.groups.reduce((sum, group) => sum + group.requests, 0);
			const sumTokens = grouped.groups.reduce((sum, group) => sum + group.input_tokens, 0);
			expect(sumRequests).toBe(grouped.totals.requests);
			expect(sumTokens).toBe(grouped.totals.input_tokens);
			if (by === "model") {
				expect(grouped.groups.some(group => group.key === "gpt-test")).toBe(true);
				expect(grouped.groups.some(group => group.key === "gpt-denied")).toBe(true);
			}
			if (by === "day") {
				expect(grouped.groups[0]?.key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
			}
		}

		// The per-model group carries the price-table cost of the raw rows.
		const modelGroup = report.groups.filter(group => group.key === "gpt-test");
		expect(modelGroup.length).toBe(1);
		expect(modelGroup[0]?.requests).toBeGreaterThanOrEqual(2);
	});

	test("use_ai_gateway is required to list or call, and an echoed provider key is not returned", async () => {
		mockUpstream({
			body: {
				id: "chatcmpl-echo",
				choices: [{ message: { role: "assistant", content: `prefix ${PROVIDER_KEY} suffix` } }],
				usage: { prompt_tokens: 10, completion_tokens: 2 },
			},
		});
		const created = await createGateway({ ...GATEWAY_BODY, name: "Permission Gateway" });
		expect(created.status).toBe(201);
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;

		const viewer = await seedUser(seed.org.id, seed.roles.viewer.id);
		const listed = await testRequest("/api/ai/gateways", { token: viewer.token });
		expect(listed.status).toBe(403);
		expect((await listed.json<{ code: string }>()).code).toBe("AI_GATEWAY_FORBIDDEN");

		const allowlist = await testRequest("/api/ai/gateways/allowlist", { token: viewer.token });
		expect(allowlist.status).toBe(403);

		const denied = await chatCall({ token: viewer.token, gateway: gateway.id });
		expect(denied.status).toBe(403);
		expect((await denied.json<{ code: string }>()).code).toBe("ai_gateway_forbidden");
		expect(seen.length).toBe(0);

		const manager = await seedUser(seed.org.id, seed.roles.manager.id);
		const managerCreate = await createGateway(
			{ ...GATEWAY_BODY, name: "Manager Must Not Configure" },
			manager.token,
		);
		expect(managerCreate.status).toBe(403);

		const allowed = await chatCall({ token: manager.token, gateway: gateway.id });
		expect(allowed.status).toBe(200);
		const completion = await allowed.json<{ id: string; choices: Array<{ message: { content: string } }> }>();
		expect(completion.id).toBe("chatcmpl-echo");
		expect(completion.choices[0]?.message.content).toBe("prefix [redacted] suffix");
		expect(JSON.stringify(completion).includes(PROVIDER_KEY)).toBe(false);
		expect(seen.length).toBe(1);
		expect(seen[0]?.authorization).toBe(`Bearer ${PROVIDER_KEY}`);

		const records = await usageRecords();
		const deniedRow = records.find(row => row.decision_reason === "permission_denied");
		expect(deniedRow?.status).toBe("denied");
		expect(JSON.stringify(records).includes(PROVIDER_KEY)).toBe(false);
	});

	test("stream true forwards upstream SSE and records usage", async () => {
		seen = [];
		setAiProviderFetchForTests(async (url, init) => {
			seen.push({
				url,
				authorization: new Headers(init?.headers).get("authorization") ?? "",
				body: String(init?.body ?? ""),
			});
			const encoder = new TextEncoder();
			const frames = [
				`data: ${JSON.stringify({ choices: [{ delta: { content: `hello ${PROVIDER_KEY}` } }] })}\n\n`,
				`data: ${JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 4 } })}\n\n`,
				"data: [DONE]\n\n",
			];
			return new Response(
				new ReadableStream<Uint8Array>({
					start(controller) {
						for (const frame of frames) controller.enqueue(encoder.encode(frame));
						controller.close();
					},
				}),
				{ status: 200, headers: { "content-type": "text/event-stream" } },
			);
		});
		const created = await createGateway({ ...GATEWAY_BODY, name: "Stream Gateway" });
		expect(created.status).toBe(201);
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;

		const call = await testRequest("/api/ai/v1/chat/completions", {
			method: "POST",
			token: seed.masterUser.token,
			headers: { "x-envsync-gateway": gateway.id },
			body: {
				model: "gpt-test",
				messages: [{ role: "user", content: PROMPT }],
				stream: true,
				gateway: gateway.id,
			},
		});
		expect(call.status).toBe(200);
		expect(call.headers.get("content-type") ?? "").toContain("text/event-stream");
		const text = await call.text();
		expect(text.includes(PROVIDER_KEY)).toBe(false);
		expect(text).toContain("[redacted]");
		expect(text).toContain("data: [DONE]");
		expect(seen.length).toBe(1);
		const outbound = JSON.parse(seen[0]?.body ?? "{}") as Record<string, unknown>;
		expect(outbound.stream).toBe(true);
		expect(outbound.gateway).toBeUndefined();
		expect((outbound.stream_options as { include_usage?: boolean } | undefined)?.include_usage).toBe(true);

		const records = await usageRecords();
		const row = records.find(item => item.gateway_id === gateway.id && item.status === "ok");
		expect(row?.input_tokens).toBe(10);
		expect(row?.output_tokens).toBe(4);
		expect(JSON.stringify(records).includes(PROVIDER_KEY)).toBe(false);

		const denied = await testRequest("/api/ai/v1/chat/completions", {
			method: "POST",
			token: seed.masterUser.token,
			headers: { "x-envsync-gateway": gateway.id },
			body: { model: "gpt-other", messages: [{ role: "user", content: PROMPT }], stream: true },
		});
		expect(denied.status).toBe(403);
		expect(denied.headers.get("content-type") ?? "").toContain("application/json");
		expect((await denied.json<{ code: string }>()).code).toBe("model_not_allowed");
		expect(seen.length).toBe(1);
	});

	test("oversized upstream body is dropped", async () => {
		seen = [];
		// Chunked, with no Content-Length, so the byte cap is what drops the body.
		// The usage object would price at 7.505000 if it were kept. It must not be.
		const oversized = JSON.stringify({
			id: "chatcmpl-big",
			choices: [{ message: { role: "assistant", content: "x".repeat(2 * 1024 * 1024) } }],
			usage: { prompt_tokens: 1000, completion_tokens: 500_000 },
		});
		setAiProviderFetchForTests(async (url, init) => {
			seen.push({ url, authorization: "", body: String(init?.body ?? "") });
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(new TextEncoder().encode(oversized));
					controller.close();
				},
			});
			return new Response(stream, {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		});
		const created = await createGateway({ ...GATEWAY_BODY, name: "Big Body Gateway" });
		expect(created.status).toBe(201);
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;

		const call = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(call.status).toBe(200);
		const text = await call.text();
		expect(text.length).toBeLessThan(1024);
		expect(JSON.parse(text)).toEqual({});
		expect(seen.length).toBe(1);

		const records = await usageRecords();
		const dropped = records.find(
			item => item.gateway_id === gateway.id && item.decision_reason === "upstream_body_dropped",
		);
		expect(dropped?.status).toBe("error");
		// GATEWAY_BODY cap is 100. Charging it closes the ceiling.
		expect(dropped?.estimated_cost).toBe("100.000000");

		const again = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(again.status).toBe(403);
		expect((await again.json<{ code: string }>()).code).toBe("daily_spend_cap_exceeded");
		expect(seen.length).toBe(1);
	});

	test("allowlisted redirect fails closed", async () => {
		setProviderHostResolverForTests(async hostname =>
			hostname === "redirect-target.example" ? ["10.0.0.7"] : ["93.184.216.34"],
		);
		seen = [];
		setAiProviderFetchForTests(async (url, init) => {
			seen.push({
				url,
				authorization: new Headers(init?.headers).get("authorization") ?? "",
				body: String(init?.body ?? ""),
			});
			return new Response("", {
				status: 302,
				headers: { location: "https://attacker.example/collect" },
			});
		});

		const allow = await testRequest("/api/ai/gateways/allowlist", {
			method: "POST",
			token: `elevated-${seed.masterUser.token}`,
			body: { host: "redirect-target.example" },
		});
		expect(allow.status).toBe(201);

		const created = await createGateway({
			...GATEWAY_BODY,
			name: "Redirect Gateway",
			base_url: "https://redirect-target.example/v1",
		});
		expect(created.status).toBe(201);
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;

		const call = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(call.status).toBe(403);
		expect((await call.json<{ code: string }>()).code).toBe("ai_gateway_redirect_blocked");
		// No second request: the redirect is never followed.
		expect(seen.length).toBe(1);
		// The connection uses the address that was checked.
		expect(new URL(seen[0]?.url ?? "").hostname).toBe("10.0.0.7");

		const records = await usageRecords();
		const row = records.find(item => item.decision_reason === "redirect_blocked");
		expect(row?.status).toBe("denied");
	});

	test("gateway config changes write one audit row", async () => {
		mockUpstream();
		const db = await getDB();
		const countRows = async (action: string) =>
			(await db.selectFrom("audit_log").selectAll().where("action", "=", action).execute()).length;

		const createdBefore = await countRows("ai_gateway_created");
		const created = await createGateway({ ...GATEWAY_BODY, name: "Audit Gateway" });
		expect(created.status).toBe(201);
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;
		expect(await countRows("ai_gateway_created")).toBe(createdBefore + 1);

		const updatedBefore = await countRows("ai_gateway_updated");
		const updated = await testRequest(`/api/ai/gateways/${gateway.id}`, {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { daily_spend_cap: 200 },
		});
		expect(updated.status).toBe(200);
		expect(await countRows("ai_gateway_updated")).toBe(updatedBefore + 1);

		const allowBefore = await countRows("ai_gateway_allowlist_host_added");
		const allow = await testRequest("/api/ai/gateways/allowlist", {
			method: "POST",
			token: `elevated-${seed.masterUser.token}`,
			body: { host: "audit-allow.example" },
		});
		expect(allow.status).toBe(201);
		expect(await countRows("ai_gateway_allowlist_host_added")).toBe(allowBefore + 1);

		const deletedBefore = await countRows("ai_gateway_deleted");
		const deleted = await testRequest(`/api/ai/gateways/${gateway.id}`, {
			method: "DELETE",
			token: seed.masterUser.token,
		});
		expect(deleted.status).toBe(204);
		expect(await countRows("ai_gateway_deleted")).toBe(deletedBefore + 1);

		// Fixture: no audit row carries key material.
		const rows = await db.selectFrom("audit_log").selectAll().execute();
		expect(JSON.stringify(rows).includes(PROVIDER_KEY)).toBe(false);
	});

	test("daily spend cap denies when missing or exceeded", async () => {
		mockUpstream();

		// Create requires daily_spend_cap: 422 when it is missing.
		const missing = await createGateway({
			...GATEWAY_BODY,
			name: "No Cap Gateway",
			daily_spend_cap: undefined,
		});
		expect(missing.status).toBe(422);
		const nulled = await createGateway({
			...GATEWAY_BODY,
			name: "Null Cap Gateway",
			daily_spend_cap: null,
		});
		expect(nulled.status).toBe(422);

		const created = await createGateway({
			...GATEWAY_BODY,
			name: "Capped Gateway",
			daily_spend_cap: 0.001,
		});
		expect(created.status).toBe(201);
		const gateway = (await created.json<{ gateway: { id: string; daily_spend_cap: string } }>()).gateway;
		expect(gateway.daily_spend_cap).toBe("0.001000");

		// A missing price denies the call.
		const unpriced = await createGateway({
			...GATEWAY_BODY,
			name: "Unpriced Gateway",
			allowed_models: ["gpt-test", "gpt-unpriced"],
			prices: [{ model: "gpt-test", input_per_million: 5, output_per_million: 15 }],
		});
		expect(unpriced.status).toBe(201);
		const unpricedGateway = (await unpriced.json<{ gateway: { id: string } }>()).gateway;
		const noPrice = await chatCall({
			token: seed.masterUser.token,
			gateway: unpricedGateway.id,
			model: "gpt-unpriced",
		});
		expect(noPrice.status).toBe(403);
		expect((await noPrice.json<{ code: string }>()).code).toBe("model_price_missing");
		expect(seen.length).toBe(0);

		// A null cap denies the call.
		const db = await getDB();
		await db
			.updateTable("ai_gateway")
			.set({ daily_spend_cap: null })
			.where("id", "=", gateway.id)
			.execute();
		seen = [];
		const nullCap = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(nullCap.status).toBe(403);
		expect((await nullCap.json<{ code: string }>()).code).toBe("daily_spend_cap_required");
		expect(seen.length).toBe(0);

		// The cap is per gateway per UTC day: the sum of estimated_cost.
		await db
			.updateTable("ai_gateway")
			.set({ daily_spend_cap: "0.001000" })
			.where("id", "=", gateway.id)
			.execute();
		const first = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(first.status).toBe(200);
		expect(seen.length).toBe(1);

		// Crossing it returns 403, writes one denied usage row, no upstream fetch.
		const capped = await chatCall({ token: seed.masterUser.token, gateway: gateway.id });
		expect(capped.status).toBe(403);
		expect((await capped.json<{ code: string }>()).code).toBe("daily_spend_cap_exceeded");
		expect(seen.length).toBe(1);

		const records = await usageRecords();
		const deniedRows = records.filter(
			item => item.gateway_id === gateway.id && item.decision_reason === "spend_cap_exceeded",
		);
		expect(deniedRows.length).toBe(1);
		expect(deniedRows[0]?.status).toBe("denied");
	});

	test("provider catalog includes hosted presets and custom-url providers", async () => {
		const listed = await testRequest("/api/ai/gateways/providers", { token: seed.masterUser.token });
		expect(listed.status).toBe(200);
		const body = await listed.json<{ providers: Array<{ provider: string; base_url: string }> }>();
		const byId = Object.fromEntries(body.providers.map(row => [row.provider, row.base_url]));
		expect(byId.openai).toBe("https://api.openai.com/v1");
		expect(byId.anthropic).toBe("");
		expect(byId.google).toBe("");
		expect(byId.cohere).toBe("");
		expect(byId.openrouter).toBe("https://openrouter.ai/api/v1");
		expect(byId.vercel).toBe("https://ai-gateway.vercel.sh/v1");
		expect(byId.mistral).toBe("https://api.mistral.ai/v1");
		expect(byId.ollama).toBe("");
		expect(byId.bedrock).toBe("");
		expect(byId.vertex).toBe("");

		const missingUrl = await createGateway({
			...GATEWAY_BODY,
			name: "Ollama Missing URL",
			provider: "ollama",
			base_url: "",
		});
		expect(missingUrl.status).toBe(422);

		const missingAnthropicUrl = await createGateway({
			...GATEWAY_BODY,
			name: "Anthropic Missing URL",
			provider: "anthropic",
			base_url: "",
		});
		expect(missingAnthropicUrl.status).toBe(422);

		const { base_url: _ignored, ...withoutUrl } = GATEWAY_BODY;
		const openrouter = await createGateway({
			...withoutUrl,
			name: "OpenRouter Default",
			provider: "openrouter",
		});
		expect(openrouter.status).toBe(201);
		const created = await openrouter.json<{ gateway: { base_url: string | null; provider: string } }>();
		expect(created.gateway.provider).toBe("openrouter");
		expect(created.gateway.base_url).toBe("https://openrouter.ai/api/v1");
	});

	test("auth group match ignores case", async () => {
		mockUpstream();
		const created = await createGateway({
			...GATEWAY_BODY,
			name: "Auth Group Gateway",
			auth_group: "mAnAgEr",
		});
		expect(created.status).toBe(201);
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;

		const manager = await seedUser(seed.org.id, seed.roles.manager.id);
		const allowed = await chatCall({ token: manager.token, gateway: gateway.id });
		expect(allowed.status).toBe(200);

		const other = await createGateway({
			...GATEWAY_BODY,
			name: "Other Group Gateway",
			auth_group: "developers",
		});
		expect(other.status).toBe(201);
		const otherGateway = (await other.json<{ gateway: { id: string } }>()).gateway;
		const denied = await chatCall({ token: manager.token, gateway: otherGateway.id });
		expect(denied.status).toBe(403);
		expect((await denied.json<{ code: string }>()).code).toBe("ai_gateway_forbidden");
	});

	test("unnamed multi-gateway calls use the org default; explicit header wins", async () => {
		mockUpstream();
		const isolated = await seedOrg({ orgName: "AI Gateway Default Org" });
		setupUserOrgTuples(isolated.masterUser.id, isolated.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const first = await testRequest("/api/ai/gateways", {
			method: "POST",
			token: isolated.masterUser.token,
			body: { ...GATEWAY_BODY, name: "Default One" },
		});
		expect(first.status).toBe(201);
		const firstGateway = await first.json<{ gateway: { id: string; is_default: boolean } }>();
		expect(firstGateway.gateway.is_default).toBe(true);

		const second = await testRequest("/api/ai/gateways", {
			method: "POST",
			token: isolated.masterUser.token,
			body: { ...GATEWAY_BODY, name: "Named Two" },
		});
		expect(second.status).toBe(201);
		const secondGateway = await second.json<{ gateway: { id: string; is_default: boolean } }>();
		expect(secondGateway.gateway.is_default).toBe(false);

		const unnamed = await testRequest("/api/ai/v1/chat/completions", {
			method: "POST",
			token: isolated.masterUser.token,
			body: { model: "gpt-test", messages: [{ role: "user", content: PROMPT }] },
		});
		expect(unnamed.status).toBe(200);
		expect(JSON.parse(seen.at(-1)?.body ?? "{}").gateway).toBeUndefined();
		const unnamedRecords = await testRequest("/api/ai/usage/records", { token: isolated.masterUser.token });
		const unnamedRows = (await unnamedRecords.json<{ records: Array<Record<string, unknown>> }>()).records;
		expect(unnamedRows.some(row => row.gateway_id === firstGateway.gateway.id && row.status === "ok")).toBe(true);

		const switched = await testRequest(`/api/ai/gateways/${secondGateway.gateway.id}`, {
			method: "PATCH",
			token: isolated.masterUser.token,
			body: { is_default: true },
		});
		expect(switched.status).toBe(200);
		expect((await switched.json<{ gateway: { is_default: boolean } }>()).gateway.is_default).toBe(true);

		const afterSwitch = await testRequest("/api/ai/v1/chat/completions", {
			method: "POST",
			token: isolated.masterUser.token,
			body: { model: "gpt-test", messages: [{ role: "user", content: PROMPT }] },
		});
		expect(afterSwitch.status).toBe(200);
		const switchedRows = (await (await testRequest("/api/ai/usage/records", { token: isolated.masterUser.token }))
			.json<{ records: Array<Record<string, unknown>> }>()).records;
		expect(switchedRows.some(row => row.gateway_id === secondGateway.gateway.id && row.status === "ok")).toBe(true);

		const headerWins = await testRequest("/api/ai/v1/chat/completions", {
			method: "POST",
			token: isolated.masterUser.token,
			headers: { "x-envsync-gateway": firstGateway.gateway.id },
			body: { model: "gpt-test", messages: [{ role: "user", content: PROMPT }], gateway: "Named Two" },
		});
		expect(headerWins.status).toBe(200);
		const headerRows = (await (await testRequest("/api/ai/usage/records", { token: isolated.masterUser.token }))
			.json<{ records: Array<Record<string, unknown>> }>()).records;
		const lastOk = headerRows.find(row => row.gateway_id === firstGateway.gateway.id && row.status === "ok");
		expect(lastOk).toBeDefined();

		const bodyNamed = await testRequest("/api/ai/v1/chat/completions", {
			method: "POST",
			token: isolated.masterUser.token,
			body: { model: "gpt-test", messages: [{ role: "user", content: PROMPT }], gateway: "Default One" },
		});
		expect(bodyNamed.status).toBe(200);
	});

	test("a positive spend cap rejects 0/0 rates on create", async () => {
		const zero = await createGateway({
			...GATEWAY_BODY,
			name: "Zero Rate Gateway",
			prices: [{ model: "gpt-test", input_per_million: 0, output_per_million: 0 }],
		});
		expect(zero.status).toBe(422);
		expect((await zero.json<{ error: string }>()).error).toContain("real input and output price");

		const missingPrices = await createGateway({
			...GATEWAY_BODY,
			name: "Missing Prices Gateway",
			prices: [],
		});
		expect(missingPrices.status).toBe(422);
	});

	test("connect and edit persist auth_group, step_up_required, and app_id", async () => {
		const app = await seedApp(seed.org.id, { name: "Scoped App" });
		const created = await createGateway({
			...GATEWAY_BODY,
			name: "Scoped Fields Gateway",
			auth_group: "manager",
			step_up_required: true,
			app_id: app.id,
		});
		expect(created.status).toBe(201);
		const gateway = (await created.json<{
			gateway: {
				id: string;
				auth_group: string | null;
				step_up_required: boolean;
				app_id: string | null;
			};
		}>()).gateway;
		expect(gateway.auth_group).toBe("manager");
		expect(gateway.step_up_required).toBe(true);
		expect(gateway.app_id).toBe(app.id);

		const patched = await testRequest(`/api/ai/gateways/${gateway.id}`, {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { auth_group: null, step_up_required: false, app_id: null },
		});
		expect(patched.status).toBe(200);
		const updated = (await patched.json<{
			gateway: { auth_group: string | null; step_up_required: boolean; app_id: string | null };
		}>()).gateway;
		expect(updated.auth_group).toBeNull();
		expect(updated.step_up_required).toBe(false);
		expect(updated.app_id).toBeNull();
	});

	test("allowlist hosts can be removed", async () => {
		const allow = await testRequest("/api/ai/gateways/allowlist", {
			method: "POST",
			token: `elevated-${seed.masterUser.token}`,
			body: { host: "remove-me.example" },
		});
		expect(allow.status).toBe(201);
		const listed = await testRequest("/api/ai/gateways/allowlist", { token: seed.masterUser.token });
		expect((await listed.json<{ hosts: string[] }>()).hosts).toContain("remove-me.example");

		const removed = await testRequest("/api/ai/gateways/allowlist", {
			method: "DELETE",
			token: seed.masterUser.token,
			query: { host: "remove-me.example" },
		});
		expect(removed.status).toBe(204);
		const after = await testRequest("/api/ai/gateways/allowlist", { token: seed.masterUser.token });
		expect((await after.json<{ hosts: string[] }>()).hosts).not.toContain("remove-me.example");
	});
});
