import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";

import { setProviderHostResolverForTests } from "@/helpers/provider-url";
import { setAiProviderFetchForTests } from "@/services/ai-proxy.service";
import { seedOrg, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { resetVaultStore } from "../helpers/kms";
import { testRequest } from "../helpers/request";

/**
 * Model Proxy catch-all routes used by `envsync model up`:
 *   POST /api/ai/anthropic/v1/messages (+ count_tokens, SSE)
 *   /api/ai/model/* generic upstream forwarding
 */

const PROVIDER_KEY = "sk-ant-provider-secret-398";
const PROMPT = "ping-prompt-398";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: async (token: string) => {
		const elevated = token.startsWith("elevated-");
		const sub = (elevated ? token.slice("elevated-".length) : token).replace("test-token-", "");
		const claims: Record<string, unknown> = { sub, iss: "http://localhost:8080", aud: "test" };
		if (elevated) claims.elevated_until = Math.floor(Date.now() / 1000) + 900;
		return claims;
	},
}));

type Seen = {
	url: string;
	method: string;
	authorization: string;
	apiKey: string;
	googleKey: string;
	anthropicVersion: string;
	anthropicBeta: string;
	contentType: string;
	accept: string;
	body: string;
};

let seen: Seen[] = [];

function headersOf(init?: RequestInit): Headers {
	return new Headers(init?.headers);
}

function recordCall(url: string, init?: RequestInit): Seen {
	const headers = headersOf(init);
	const row: Seen = {
		url,
		method: (init?.method ?? "GET").toUpperCase(),
		authorization: headers.get("authorization") ?? "",
		apiKey: headers.get("x-api-key") ?? "",
		googleKey: headers.get("x-goog-api-key") ?? "",
		anthropicVersion: headers.get("anthropic-version") ?? "",
		anthropicBeta: headers.get("anthropic-beta") ?? "",
		contentType: headers.get("content-type") ?? "",
		accept: headers.get("accept") ?? "",
		body: String(init?.body ?? ""),
	};
	seen.push(row);
	return row;
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

function sseResponse(frames: string[], status = 200) {
	const encoder = new TextEncoder();
	return new Response(
		new ReadableStream<Uint8Array>({
			start(controller) {
				for (const frame of frames) controller.enqueue(encoder.encode(frame));
				controller.close();
			},
		}),
		{ status, headers: { "content-type": "text/event-stream" } },
	);
}

function mockUpstream(
	handler: (url: string, init?: RequestInit) => Response | Promise<Response> = () =>
		jsonResponse({ id: "msg_1", content: [{ type: "text", text: "ok" }], usage: { input_tokens: 8, output_tokens: 2 } }),
) {
	seen = [];
	setProviderHostResolverForTests(async () => ["93.184.216.34"]);
	setAiProviderFetchForTests(async (url, init) => {
		recordCall(url, init);
		return handler(url, init);
	});
}

let seed: SeedOrgResult;

beforeAll(async () => {
	seed = await seedOrg({ orgName: "AI Model Proxy Org" });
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

const ANTHROPIC_GATEWAY = {
	name: "Anthropic Production",
	provider: "anthropic",
	base_url: "https://api.anthropic.com",
	allowed_models: ["claude-test"],
	auth_group: null,
	step_up_required: false,
	app_id: null,
	provider_key: PROVIDER_KEY,
	daily_spend_cap: 100,
	prices: [{ model: "claude-test", input_per_million: 3, output_per_million: 15 }],
};

const GENERIC_GATEWAY = {
	name: "LiteLLM Production",
	provider: "litellm",
	base_url: "https://llm.example.com/v1",
	allowed_models: ["gpt-test"],
	auth_group: null,
	step_up_required: false,
	app_id: null,
	provider_key: PROVIDER_KEY,
	daily_spend_cap: 50,
	prices: [{ model: "gpt-test", input_per_million: 1, output_per_million: 2 }],
};

async function createGateway(body: Record<string, unknown>, token = seed.masterUser.token) {
	return testRequest("/api/ai/gateways", { method: "POST", token, body });
}

async function usageRecords() {
	const res = await testRequest("/api/ai/usage/records", { token: seed.masterUser.token });
	expect(res.status).toBe(200);
	return (await res.json<{ records: Array<Record<string, unknown>> }>()).records;
}

const MESSAGES_BODY = {
	model: "claude-test",
	max_tokens: 32,
	messages: [{ role: "user", content: PROMPT }],
};

describe("POST /api/ai/anthropic/v1/messages", () => {
	test("forwards JSON to the Anthropic upstream with the sealed x-api-key", async () => {
		mockUpstream(() =>
			jsonResponse({
				id: "msg_1",
				type: "message",
				role: "assistant",
				content: [{ type: "text", text: "ok" }],
				model: "claude-test",
				usage: { input_tokens: 10, output_tokens: 4 },
			}),
		);
		const created = await createGateway(ANTHROPIC_GATEWAY);
		expect(created.status).toBe(201);
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;

		const call = await testRequest("/api/ai/anthropic/v1/messages", {
			method: "POST",
			token: seed.masterUser.token,
			headers: {
				"x-envsync-gateway": gateway.id,
				"anthropic-version": "2023-06-01",
				"anthropic-beta": "tools-2024-04-04",
			},
			body: MESSAGES_BODY,
		});
		expect(call.status).toBe(200);
		const payload = await call.json<{ id: string; content: unknown }>();
		expect(payload.id).toBe("msg_1");
		expect(JSON.stringify(payload).includes(PROVIDER_KEY)).toBe(false);
		expect(seen.length).toBe(1);
		expect(new URL(seen[0]?.url ?? "").pathname).toBe("/v1/messages");
		expect(seen[0]?.method).toBe("POST");
		expect(seen[0]?.apiKey).toBe(PROVIDER_KEY);
		expect(seen[0]?.authorization).toBe("");
		expect(seen[0]?.anthropicVersion).toBe("2023-06-01");
		expect(seen[0]?.anthropicBeta).toBe("tools-2024-04-04");
		expect(seen[0]?.contentType).toContain("application/json");
		const outbound = JSON.parse(seen[0]?.body ?? "{}") as Record<string, unknown>;
		expect(outbound.model).toBe("claude-test");
		expect(outbound.gateway).toBeUndefined();

		const records = await usageRecords();
		const row = records.find(item => item.gateway_id === gateway.id && item.status === "ok");
		expect(row?.model).toBe("claude-test");
		expect(row?.input_tokens).toBe(10);
		expect(row?.output_tokens).toBe(4);
		expect(JSON.stringify(records).includes(PROVIDER_KEY)).toBe(false);
	});

	test("forwards SSE frames, redacts the provider key, and records streamed usage", async () => {
		mockUpstream(() =>
			sseResponse([
				`event: message_start\ndata: ${JSON.stringify({
					type: "message_start",
					message: { id: "msg_s", usage: { input_tokens: 12, output_tokens: 1 } },
				})}\n\n`,
				`event: content_block_delta\ndata: ${JSON.stringify({
					type: "content_block_delta",
					delta: { type: "text_delta", text: `hello ${PROVIDER_KEY}` },
				})}\n\n`,
				`event: message_delta\ndata: ${JSON.stringify({
					type: "message_delta",
					usage: { output_tokens: 8 },
				})}\n\n`,
				"event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
			]),
		);
		const created = await createGateway({ ...ANTHROPIC_GATEWAY, name: "Anthropic Stream" });
		expect(created.status).toBe(201);
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;

		const call = await testRequest("/api/ai/anthropic/v1/messages", {
			method: "POST",
			token: seed.masterUser.token,
			headers: {
				"x-envsync-gateway": gateway.id,
				"anthropic-version": "2023-06-01",
				accept: "text/event-stream",
			},
			body: { ...MESSAGES_BODY, stream: true },
		});
		expect(call.status).toBe(200);
		expect(call.headers.get("content-type") ?? "").toContain("text/event-stream");
		const text = await call.text();
		expect(text.includes(PROVIDER_KEY)).toBe(false);
		expect(text).toContain("[redacted]");
		expect(text).toContain("event: message_stop");
		expect(new URL(seen[0]?.url ?? "").pathname).toBe("/v1/messages");
		expect(seen[0]?.apiKey).toBe(PROVIDER_KEY);

		const records = await usageRecords();
		const row = records.find(item => item.gateway_id === gateway.id && item.status === "ok");
		expect(row?.input_tokens).toBe(12);
		expect(row?.output_tokens).toBe(8);
	});

	test("forwards count_tokens on the remaining Anthropic path", async () => {
		mockUpstream(() => jsonResponse({ input_tokens: 21 }));
		const created = await createGateway({ ...ANTHROPIC_GATEWAY, name: "Anthropic Count" });
		expect(created.status).toBe(201);
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;

		const call = await testRequest("/api/ai/anthropic/v1/messages/count_tokens", {
			method: "POST",
			token: seed.masterUser.token,
			headers: {
				"x-envsync-gateway": gateway.id,
				"anthropic-version": "2023-06-01",
			},
			body: MESSAGES_BODY,
		});
		expect(call.status).toBe(200);
		expect((await call.json<{ input_tokens: number }>()).input_tokens).toBe(21);
		expect(new URL(seen[0]?.url ?? "").pathname).toBe("/v1/messages/count_tokens");
		expect(seen[0]?.apiKey).toBe(PROVIDER_KEY);
	});

	test("rejects missing auth, disallowed models, and unknown gateways without calling upstream", async () => {
		mockUpstream();
		const created = await createGateway({ ...ANTHROPIC_GATEWAY, name: "Anthropic Policy" });
		expect(created.status).toBe(201);
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;

		const unauth = await testRequest("/api/ai/anthropic/v1/messages", {
			method: "POST",
			body: MESSAGES_BODY,
		});
		expect(unauth.status).toBe(401);
		expect((await unauth.json<{ code: string }>()).code).toBe("AUTH_MISSING");

		const denied = await testRequest("/api/ai/anthropic/v1/messages", {
			method: "POST",
			token: seed.masterUser.token,
			headers: { "x-envsync-gateway": gateway.id },
			body: { ...MESSAGES_BODY, model: "claude-other", stream: true },
		});
		expect(denied.status).toBe(403);
		expect(denied.headers.get("content-type") ?? "").toContain("application/json");
		expect((await denied.json<{ code: string }>()).code).toBe("model_not_allowed");

		const missing = await testRequest("/api/ai/anthropic/v1/messages", {
			method: "POST",
			token: seed.masterUser.token,
			headers: { "x-envsync-gateway": "does-not-exist" },
			body: MESSAGES_BODY,
		});
		expect(missing.status).toBe(404);
		expect((await missing.json<{ code: string }>()).code).toBe("gateway_not_found");

		expect(seen.length).toBe(0);
	});
});

describe("/api/ai/model/*", () => {
	test("forwards the remaining path, query string, method, and Bearer credentials", async () => {
		mockUpstream(() =>
			jsonResponse({
				id: "chatcmpl-1",
				choices: [{ message: { role: "assistant", content: "ok" } }],
				usage: { prompt_tokens: 6, completion_tokens: 3 },
			}),
		);
		const created = await createGateway(GENERIC_GATEWAY);
		expect(created.status).toBe(201);
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;

		const call = await testRequest("/api/ai/model/chat/completions", {
			method: "POST",
			token: seed.masterUser.token,
			headers: { "x-envsync-gateway": gateway.id },
			query: { beta: "1" },
			body: {
				model: "gpt-test",
				messages: [{ role: "user", content: PROMPT }],
			},
		});
		expect(call.status).toBe(200);
		expect((await call.json<{ id: string }>()).id).toBe("chatcmpl-1");
		expect(seen.length).toBe(1);
		expect(new URL(seen[0]?.url ?? "").pathname).toBe("/v1/chat/completions");
		expect(new URL(seen[0]?.url ?? "").search).toBe("?beta=1");
		expect(seen[0]?.method).toBe("POST");
		expect(seen[0]?.authorization).toBe(`Bearer ${PROVIDER_KEY}`);
		expect(seen[0]?.apiKey).toBe("");
		expect(seen[0]?.contentType).toContain("application/json");

		const records = await usageRecords();
		const row = records.find(item => item.gateway_id === gateway.id && item.status === "ok");
		expect(row?.input_tokens).toBe(6);
		expect(row?.output_tokens).toBe(3);
	});

	test("forwards streaming SSE and preserves upstream status", async () => {
		mockUpstream(() =>
			sseResponse([
				`data: ${JSON.stringify({ choices: [{ delta: { content: "one" } }] })}\n\n`,
				`data: ${JSON.stringify({ usage: { prompt_tokens: 4, completion_tokens: 2 } })}\n\n`,
				"data: [DONE]\n\n",
			]),
		);
		const created = await createGateway({ ...GENERIC_GATEWAY, name: "LiteLLM Stream" });
		expect(created.status).toBe(201);
		const gateway = (await created.json<{ gateway: { id: string } }>()).gateway;

		const call = await testRequest("/api/ai/model/chat/completions", {
			method: "POST",
			token: seed.masterUser.token,
			headers: { "x-envsync-gateway": gateway.id },
			body: {
				model: "gpt-test",
				messages: [{ role: "user", content: PROMPT }],
				stream: true,
			},
		});
		expect(call.status).toBe(200);
		expect(call.headers.get("content-type") ?? "").toContain("text/event-stream");
		const text = await call.text();
		expect(text).toContain("one");
		expect(text).toContain("[DONE]");
		expect(text.includes(PROVIDER_KEY)).toBe(false);
		expect(new URL(seen[0]?.url ?? "").pathname).toBe("/v1/chat/completions");
		expect(seen[0]?.authorization).toBe(`Bearer ${PROVIDER_KEY}`);

		const records = await usageRecords();
		const row = records.find(item => item.gateway_id === gateway.id && item.status === "ok");
		expect(row?.input_tokens).toBe(4);
		expect(row?.output_tokens).toBe(2);
	});

	test("unknown gateway is 404 and a missing default is 422 without an upstream call", async () => {
		mockUpstream();
		const isolated = await seedOrg({ orgName: "AI Model Proxy Empty Org" });
		setupUserOrgTuples(isolated.masterUser.id, isolated.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});

		const missing = await testRequest("/api/ai/model/foo", {
			method: "POST",
			token: isolated.masterUser.token,
			headers: { "x-envsync-gateway": "missing-gateway" },
			body: { model: "gpt-test", messages: [{ role: "user", content: PROMPT }] },
		});
		expect(missing.status).toBe(404);
		expect((await missing.json<{ code: string }>()).code).toBe("gateway_not_found");

		const required = await testRequest("/api/ai/model/foo", {
			method: "POST",
			token: isolated.masterUser.token,
			body: { model: "gpt-test", messages: [{ role: "user", content: PROMPT }] },
		});
		expect([400, 422]).toContain(required.status);
		expect((await required.json<{ code: string }>()).code).toBe("gateway_required");
		expect(seen.length).toBe(0);
	});
});
