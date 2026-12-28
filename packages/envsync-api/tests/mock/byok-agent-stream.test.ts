import { afterEach, describe, expect, mock, test } from "bun:test";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: async (token: string) => {
		const elevated = token.startsWith("elevated-");
		const sub = (elevated ? token.slice("elevated-".length) : token).replace("test-token-", "");
		const claims: Record<string, unknown> = { sub, iss: "http://localhost:8080", aud: "test" };
		if (elevated) claims.elevated_until = Math.floor(Date.now() / 1000) + 900;
		return claims;
	},
}));

import { setProviderHostResolverForTests } from "@/helpers/provider-url";
import { ByokAgentService, MAX_ASSEMBLED_CHARS, MAX_PENDING_SSE_CHARS, setByokAgentFetchForTests } from "@/services/byok-agent.service";
import { getDB, seedOrg, seedUser } from "../helpers/db";
import { testRequest } from "../helpers/request";

/**
 * CLN-204 proofs. The sentinel is long so a key_hint cannot satisfy an
 * assertion that the full key is absent from the SSE frames and the JSON.
 */
const STREAM_KEY = "sk-sentinel-cln204-stream-key";

let upstreamCalls = 0;

function openaiDelta(content: string, finish: string | null = null) {
	return `data: ${JSON.stringify({
		choices: [{ index: 0, delta: { content }, finish_reason: finish }],
		provider_key: STREAM_KEY,
	})}\n\n`;
}

function sseBody(parts: string[], failAfter = false) {
	const encoder = new TextEncoder();
	return new ReadableStream<Uint8Array>({
		pull(controller) {
			const next = parts.shift();
			if (next !== undefined) {
				controller.enqueue(encoder.encode(next));
				return;
			}
			if (failAfter) controller.error(new Error("dropped"));
			else controller.close();
		},
	});
}

function installUpstream(status: number, parts: string[], failAfter = false) {
	upstreamCalls = 0;
	setProviderHostResolverForTests(async () => ["93.184.216.34"]);
	setByokAgentFetchForTests(async (url, init) => {
		upstreamCalls += 1;
		const headers = new Headers(init.headers ?? undefined);
		const raw = typeof init.body === "string" ? init.body : "";
		const authorized = headers.get("authorization") === `Bearer ${STREAM_KEY}`;
		const hidden = !raw.includes(STREAM_KEY) && url.includes("/chat/completions");
		if (!authorized || !hidden || init.method !== "POST") {
			return new Response("{}", { status: 500, headers: { "content-type": "application/json" } });
		}
		if (status !== 200) {
			return new Response(JSON.stringify({ error: STREAM_KEY, provider_key: STREAM_KEY }), {
				status,
				headers: { "content-type": "application/json" },
			});
		}
		return new Response(sseBody(parts, failAfter), {
			status: 200,
			headers: { "content-type": "text/event-stream" },
		});
	});
}

afterEach(() => {
	setByokAgentFetchForTests(null);
	setProviderHostResolverForTests(null);
	upstreamCalls = 0;
});

function gatewayBody(name: string, overrides: Record<string, unknown> = {}) {
	return {
		provider: "openai",
		base_url: "https://api.openai.com/v1",
		allowed_models: ["gpt-4o-mini"],
		provider_key: STREAM_KEY,
		daily_spend_cap: 25,
		prices: [{ model: "gpt-4o-mini", input_per_million: 0.15, output_per_million: 0.6 }],
		...overrides,
		name,
	};
}

function parseSse(text: string) {
	return text
		.split("\n\n")
		.map(frame => frame.trim())
		.filter(frame => frame.length > 0)
		.map(frame => {
			let event = "message";
			const data: string[] = [];
			for (const line of frame.split("\n")) {
				if (line.startsWith("event:")) event = line.slice("event:".length).trim();
				if (line.startsWith("data:")) data.push(line.slice("data:".length).trim());
			}
			return { event, data: data.join("\n") };
		});
}

function allowProviderHost() {
	setProviderHostResolverForTests(async () => ["93.184.216.34"]);
}

async function createGateway(token: string, name: string, overrides: Record<string, unknown> = {}) {
	allowProviderHost();
	const created = await testRequest("/api/ai/gateways", {
		method: "POST",
		token,
		body: gatewayBody(name, overrides),
	});
	expect(created.status).toBe(201);
	const createdText = await created.text();
	expect(createdText.includes(STREAM_KEY)).toBe(false);
	return JSON.parse(createdText).gateway.id as string;
}

async function openConversation(token: string, gatewayId: string) {
	const stored = await testRequest("/api/ai/agent/conversations", {
		method: "POST",
		token,
		body: { gateway_id: gatewayId, title: "Stream thread" },
	});
	expect(stored.status).toBe(201);
	const storedText = await stored.text();
	expect(storedText.includes(STREAM_KEY)).toBe(false);
	return JSON.parse(storedText).conversation.id as string;
}

async function readyConversation(orgName: string, overrides: Record<string, unknown> = {}) {
	const seed = await seedOrg({ orgName });
	const gatewayId = await createGateway(seed.masterUser.token, orgName, overrides);
	const conversationId = await openConversation(seed.masterUser.token, gatewayId);
	return { seed, conversationId, gatewayId };
}

async function messageRows(conversationId: string) {
	const db = await getDB();
	return db
		.selectFrom("byok_message")
		.select(["role", "body", "status"])
		.where("conversation_id", "=", conversationId)
		.orderBy("created_at", "asc")
		.orderBy("id", "asc")
		.execute();
}

async function postMessage(token: string, conversationId: string, body: string) {
	return testRequest(`/api/ai/agent/conversations/${conversationId}/messages`, {
		method: "POST",
		token,
		body: { body },
	});
}

describe("byok agent stream", () => {
	test("stream forwards tokens and hides the key", async () => {
		const { seed, conversationId } = await readyConversation("CLN-204 Tokens");
		installUpstream(200, [openaiDelta("Hello"), `${openaiDelta(" there")}data: [DONE]\n\n`]);
		const streamed = await postMessage(seed.masterUser.token, conversationId, "Say hello");
		expect(streamed.status).toBe(200);
		expect(streamed.headers.get("content-type") ?? "").toContain("text/event-stream");
		const text = await streamed.text();
		const events = parseSse(text);
		expect(events.map(event => event.event)).toEqual(["token", "token", "done"]);
		expect(JSON.parse(events[0]?.data ?? "{}")).toEqual({ text: "Hello" });
		expect(JSON.parse(events[1]?.data ?? "{}")).toEqual({ text: " there" });
		const done = JSON.parse(events[2]?.data ?? "{}") as { message?: { body?: string; status?: string; role?: string } };
		expect(done.message?.role).toBe("assistant");
		expect(done.message?.body).toBe("Hello there");
		expect(done.message?.status).toBe("complete");
		expect(text.includes(STREAM_KEY)).toBe(false);
		expect(text.includes("provider_key")).toBe(false);
		expect(upstreamCalls).toBe(1);
	});

	test("history is private to the member", async () => {
		const { seed, conversationId } = await readyConversation("CLN-204 History");
		installUpstream(200, [`${openaiDelta("Kept.")}data: [DONE]\n\n`]);
		const streamed = await postMessage(seed.masterUser.token, conversationId, "Ship the thread");
		expect(streamed.status).toBe(200);
		const streamedText = await streamed.text();
		expect(parseSse(streamedText).some(event => event.event === "done")).toBe(true);
		expect(streamedText.includes(STREAM_KEY)).toBe(false);

		const own = await testRequest(`/api/ai/agent/conversations/${conversationId}`, {
			token: seed.masterUser.token,
		});
		expect(own.status).toBe(200);
		const ownText = await own.text();
		const messages = JSON.parse(ownText).messages as Array<{
			role: string;
			body: string;
			status: string;
			tool_call: null;
		}>;
		expect(messages.map(message => [message.role, message.body, message.status])).toEqual([
			["user", "Ship the thread", "complete"],
			["assistant", "Kept.", "complete"],
		]);
		expect(messages.every(message => message.tool_call === null)).toBe(true);
		expect(ownText.includes(STREAM_KEY)).toBe(false);
		expect(ownText.includes("provider_key")).toBe(false);

		const other = await seedUser(seed.org.id, seed.roles.manager.id);
		upstreamCalls = 0;
		const hidden = await testRequest(`/api/ai/agent/conversations/${conversationId}`, {
			token: other.token,
		});
		expect(hidden.status).toBe(404);
		const hiddenText = await hidden.text();
		expect(hiddenText.includes("Ship the thread")).toBe(false);
		expect(hiddenText.includes("Kept.")).toBe(false);
		expect(hiddenText.includes(STREAM_KEY)).toBe(false);
		const refused = await postMessage(other.token, conversationId, "nope");
		expect(refused.status).toBe(404);
		expect(upstreamCalls).toBe(0);
		expect((await refused.text()).includes(STREAM_KEY)).toBe(false);
	});

	test("stream maps invalid key and rate limit", async () => {
		const { seed, conversationId } = await readyConversation("CLN-204 Map");
		installUpstream(401, []);
		const unauthorized = await postMessage(seed.masterUser.token, conversationId, "First try");
		expect(unauthorized.status).toBe(200);
		const unauthorizedText = await unauthorized.text();
		expect(parseSse(unauthorizedText).map(event => event.event)).toEqual(["invalid_key"]);
		expect(JSON.parse(parseSse(unauthorizedText)[0]?.data ?? "{}")).toEqual({ code: "invalid_key" });
		expect(unauthorizedText.includes(STREAM_KEY)).toBe(false);
		expect(unauthorizedText.includes("provider_key")).toBe(false);
		expect(upstreamCalls).toBe(1);

		installUpstream(429, []);
		const limited = await postMessage(seed.masterUser.token, conversationId, "Second try");
		expect(limited.status).toBe(200);
		const limitedText = await limited.text();
		expect(parseSse(limitedText).map(event => event.event)).toEqual(["rate_limited"]);
		expect(JSON.parse(parseSse(limitedText)[0]?.data ?? "{}")).toEqual({ code: "rate_limited" });
		expect(limitedText.includes(STREAM_KEY)).toBe(false);
		expect(limitedText.includes("provider_key")).toBe(false);
		expect(upstreamCalls).toBe(1);

		const db = await getDB();
		const rows = await db
			.selectFrom("byok_message")
			.select(["role", "body", "status"])
			.where("conversation_id", "=", conversationId)
			.execute();
		expect(rows.some(row => row.role === "assistant")).toBe(false);
		expect(rows.map(row => row.body).join("\n").includes(STREAM_KEY)).toBe(false);
	});

	test("a dropped stream keeps the partial reply", async () => {
		const { seed, conversationId } = await readyConversation("CLN-204 Drop");
		installUpstream(200, [openaiDelta("Partial reply")], true);
		const streamed = await postMessage(seed.masterUser.token, conversationId, "Keep going");
		expect(streamed.status).toBe(200);
		const text = await streamed.text();
		const events = parseSse(text);
		expect(events[0]?.event).toBe("token");
		expect(JSON.parse(events[0]?.data ?? "{}")).toEqual({ text: "Partial reply" });
		expect(events.some(event => event.event === "done")).toBe(false);
		expect(text.includes(STREAM_KEY)).toBe(false);
		expect(text.includes("provider_key")).toBe(false);

		const own = await testRequest(`/api/ai/agent/conversations/${conversationId}`, {
			token: seed.masterUser.token,
		});
		expect(own.status).toBe(200);
		const ownText = await own.text();
		const messages = JSON.parse(ownText).messages as Array<{ role: string; body: string; status: string }>;
		expect(messages.map(message => [message.role, message.body, message.status])).toEqual([
			["user", "Keep going", "complete"],
			["assistant", "Partial reply", "incomplete"],
		]);
		expect(ownText.includes(STREAM_KEY)).toBe(false);
	});

	test("a dropped stream without usage bills the daily cap", async () => {
		const seed = await seedOrg({ orgName: "CLN-204 Dropped Spend" });
		const gatewayId = await createGateway(seed.masterUser.token, "CLN-204 Dropped Spend", {
			daily_spend_cap: 5,
			prices: [{ model: "gpt-4o-mini", input_per_million: 1_000_000, output_per_million: 1_000_000 }],
		});
		const conversationId = await openConversation(seed.masterUser.token, gatewayId);
		installUpstream(200, [openaiDelta("Partial reply")], true);
		const streamed = await postMessage(seed.masterUser.token, conversationId, "Keep going");
		expect(streamed.status).toBe(200);
		const text = await streamed.text();
		expect(text.includes(STREAM_KEY)).toBe(false);
		expect(parseSse(text).some(event => event.event === "token")).toBe(true);
		expect(parseSse(text).some(event => event.event === "done")).toBe(false);

		const db = await getDB();
		const usage = await db
			.selectFrom("ai_gateway_usage")
			.select(["status", "decision_reason", "estimated_cost", "input_tokens", "output_tokens"])
			.where("gateway_id", "=", gatewayId)
			.execute();
		expect(usage).toHaveLength(1);
		expect(usage[0]?.status).toBe("error");
		expect(usage[0]?.decision_reason).toBe("stream_incomplete");
		expect(Number(usage[0]?.estimated_cost)).toBe(5);
		expect(usage[0]?.input_tokens).toBe(0);
		expect(usage[0]?.output_tokens).toBe(0);

		installUpstream(200, [`${openaiDelta("Again")}data: [DONE]\n\n`]);
		const second = await postMessage(seed.masterUser.token, conversationId, "Should be capped");
		expect(second.status).toBe(403);
		const secondText = await second.text();
		expect(JSON.parse(secondText).code).toBe("daily_spend_cap_exceeded");
		expect(secondText.includes(STREAM_KEY)).toBe(false);
		expect(upstreamCalls).toBe(0);
	});

	test("a finished stream that omits usage bills the daily cap", async () => {
		const seed = await seedOrg({ orgName: "CLN-204 Omitted Usage" });
		const gatewayId = await createGateway(seed.masterUser.token, "CLN-204 Omitted Usage", {
			daily_spend_cap: 3,
			prices: [{ model: "gpt-4o-mini", input_per_million: 1_000_000, output_per_million: 1_000_000 }],
		});
		const conversationId = await openConversation(seed.masterUser.token, gatewayId);
		installUpstream(200, [`${openaiDelta("Done.")}data: [DONE]\n\n`]);
		const streamed = await postMessage(seed.masterUser.token, conversationId, "No usage object");
		expect(streamed.status).toBe(200);
		const text = await streamed.text();
		expect(parseSse(text).some(event => event.event === "done")).toBe(true);
		expect(text.includes(STREAM_KEY)).toBe(false);

		const db = await getDB();
		const usage = await db
			.selectFrom("ai_gateway_usage")
			.select(["status", "decision_reason", "estimated_cost"])
			.where("gateway_id", "=", gatewayId)
			.execute();
		expect(usage).toHaveLength(1);
		expect(usage[0]?.status).toBe("ok");
		expect(usage[0]?.decision_reason).toBe("usage_missing");
		expect(Number(usage[0]?.estimated_cost)).toBe(3);

		const second = await postMessage(seed.masterUser.token, conversationId, "Over the cap");
		expect(second.status).toBe(403);
		expect(JSON.parse(await second.text()).code).toBe("daily_spend_cap_exceeded");
		expect(upstreamCalls).toBe(1);
	});

	test("an upstream error without assistant text does not bill the daily cap", async () => {
		const seed = await seedOrg({ orgName: "CLN-204 Unbilled Error" });
		const gatewayId = await createGateway(seed.masterUser.token, "CLN-204 Unbilled Error", {
			daily_spend_cap: 4,
			prices: [{ model: "gpt-4o-mini", input_per_million: 1_000_000, output_per_million: 1 }],
		});
		const conversationId = await openConversation(seed.masterUser.token, gatewayId);
		installUpstream(401, []);
		const rejected = await postMessage(seed.masterUser.token, conversationId, "Bad key");
		expect(rejected.status).toBe(200);
		expect(parseSse(await rejected.text()).map(event => event.event)).toEqual(["invalid_key"]);

		const db = await getDB();
		const denied = await db
			.selectFrom("ai_gateway_usage")
			.select(["estimated_cost", "status"])
			.where("gateway_id", "=", gatewayId)
			.execute();
		expect(denied).toHaveLength(1);
		expect(Number(denied[0]?.estimated_cost)).toBe(0);

		const pricedFrame = `data: ${JSON.stringify({
			choices: [{ index: 0, delta: { content: "Ok." }, finish_reason: "stop" }],
			usage: { prompt_tokens: 1, completion_tokens: 0 },
		})}\n\ndata: [DONE]\n\n`;
		installUpstream(200, [pricedFrame]);
		const next = await postMessage(seed.masterUser.token, conversationId, "Still allowed");
		expect(next.status).toBe(200);
		expect(parseSse(await next.text()).some(event => event.event === "done")).toBe(true);
		expect(upstreamCalls).toBe(1);
	});

	test("stream refuses a gateway auth group the member does not have", async () => {
		const seed = await seedOrg({ orgName: "CLN-204 Auth Group" });
		const gatewayId = await createGateway(seed.masterUser.token, "CLN-204 Developers", {
			auth_group: "developers",
		});
		const manager = await seedUser(seed.org.id, seed.roles.manager.id);
		const managerConversation = await openConversation(manager.token, gatewayId);
		installUpstream(200, [`${openaiDelta("hidden")}data: [DONE]\n\n`]);
		const denied = await postMessage(manager.token, managerConversation, "Use the restricted gateway");
		expect(denied.status).toBe(403);
		const deniedText = await denied.text();
		expect(JSON.parse(deniedText).code).toBe("ai_gateway_forbidden");
		expect(deniedText.includes(STREAM_KEY)).toBe(false);
		expect(upstreamCalls).toBe(0);
		expect(await messageRows(managerConversation)).toEqual([]);

		const matchedId = await createGateway(seed.masterUser.token, "CLN-204 Managers", {
			auth_group: "MaNaGeR",
		});
		const matchedConversation = await openConversation(manager.token, matchedId);
		installUpstream(200, [`${openaiDelta("Allowed.")}data: [DONE]\n\n`]);
		const allowed = await postMessage(manager.token, matchedConversation, "Use the matching gateway");
		expect(allowed.status).toBe(200);
		const allowedText = await allowed.text();
		expect(parseSse(allowedText).some(event => event.event === "done")).toBe(true);
		expect(allowedText.includes(STREAM_KEY)).toBe(false);
		expect(upstreamCalls).toBe(1);

		const adminConversation = await openConversation(seed.masterUser.token, gatewayId);
		installUpstream(200, [`${openaiDelta("Admin.")}data: [DONE]\n\n`]);
		const bypass = await postMessage(seed.masterUser.token, adminConversation, "Managers may configure");
		expect(bypass.status).toBe(200);
		const bypassText = await bypass.text();
		expect(parseSse(bypassText).some(event => event.event === "done")).toBe(true);
		expect(bypassText.includes(STREAM_KEY)).toBe(false);
		expect(upstreamCalls).toBe(1);
	});

	test("stream requires step-up when the gateway demands it", async () => {
		const { seed, conversationId } = await readyConversation("CLN-204 Step Up", {
			step_up_required: true,
		});
		installUpstream(200, [`${openaiDelta("elevated")}data: [DONE]\n\n`]);
		const denied = await postMessage(seed.masterUser.token, conversationId, "Before elevation");
		expect(denied.status).toBe(403);
		const deniedText = await denied.text();
		const deniedBody = JSON.parse(deniedText) as { code?: string; authorize_url?: string };
		expect(deniedBody.code).toBe("STEP_UP_REQUIRED");
		expect(deniedBody.authorize_url ?? "").toContain("prompt=login");
		expect(deniedText.includes(STREAM_KEY)).toBe(false);
		expect(upstreamCalls).toBe(0);
		expect(await messageRows(conversationId)).toEqual([]);

		const elevated = await postMessage(`elevated-${seed.masterUser.token}`, conversationId, "After elevation");
		expect(elevated.status).toBe(200);
		const elevatedText = await elevated.text();
		expect(parseSse(elevatedText).some(event => event.event === "done")).toBe(true);
		expect(elevatedText.includes(STREAM_KEY)).toBe(false);
		expect(upstreamCalls).toBe(1);
	});

	test("stream enforces the daily spend cap and records usage", async () => {
		const seed = await seedOrg({ orgName: "CLN-204 Spend" });
		const blockedId = await createGateway(seed.masterUser.token, "CLN-204 Zero Cap", {
			daily_spend_cap: 0,
		});
		const blockedConversation = await openConversation(seed.masterUser.token, blockedId);
		installUpstream(200, [`${openaiDelta("no")}data: [DONE]\n\n`]);
		const blocked = await postMessage(seed.masterUser.token, blockedConversation, "Should not send");
		expect(blocked.status).toBe(403);
		const blockedText = await blocked.text();
		expect(JSON.parse(blockedText).code).toBe("daily_spend_cap_exceeded");
		expect(blockedText.includes(STREAM_KEY)).toBe(false);
		expect(upstreamCalls).toBe(0);
		expect(await messageRows(blockedConversation)).toEqual([]);

		const pricedId = await createGateway(seed.masterUser.token, "CLN-204 Priced", {
			daily_spend_cap: 1,
			prices: [{ model: "gpt-4o-mini", input_per_million: 1_000_000, output_per_million: 1 }],
		});
		const pricedConversation = await openConversation(seed.masterUser.token, pricedId);
		const pricedFrame = `data: ${JSON.stringify({
			choices: [{ index: 0, delta: { content: "Priced." }, finish_reason: "stop" }],
			usage: { prompt_tokens: 2, completion_tokens: 0 },
		})}\n\ndata: [DONE]\n\n`;
		installUpstream(200, [pricedFrame]);
		const first = await postMessage(seed.masterUser.token, pricedConversation, "Count this");
		expect(first.status).toBe(200);
		const firstText = await first.text();
		expect(parseSse(firstText).some(event => event.event === "done")).toBe(true);
		expect(firstText.includes(STREAM_KEY)).toBe(false);
		expect(upstreamCalls).toBe(1);

		const db = await getDB();
		const usage = await db
			.selectFrom("ai_gateway_usage")
			.select(["status", "decision_reason", "estimated_cost", "input_tokens"])
			.where("gateway_id", "=", pricedId)
			.execute();
		expect(usage).toHaveLength(1);
		expect(usage[0]?.status).toBe("ok");
		expect(usage[0]?.decision_reason).toBe(null);
		expect(Number(usage[0]?.estimated_cost)).toBe(2);
		expect(usage[0]?.input_tokens).toBe(2);

		const second = await postMessage(seed.masterUser.token, pricedConversation, "Over the cap");
		expect(second.status).toBe(403);
		const secondText = await second.text();
		expect(JSON.parse(secondText).code).toBe("daily_spend_cap_exceeded");
		expect(secondText.includes(STREAM_KEY)).toBe(false);
		expect(upstreamCalls).toBe(1);
		const rows = await messageRows(pricedConversation);
		expect(rows.filter(row => row.role === "user")).toHaveLength(1);

		const uncappedId = await createGateway(seed.masterUser.token, "CLN-204 Null Cap");
		await db.updateTable("ai_gateway").set({ daily_spend_cap: null }).where("id", "=", uncappedId).execute();
		const uncappedConversation = await openConversation(seed.masterUser.token, uncappedId);
		installUpstream(200, [`${openaiDelta("no")}data: [DONE]\n\n`]);
		const missing = await postMessage(seed.masterUser.token, uncappedConversation, "No ceiling");
		expect(missing.status).toBe(403);
		const missingText = await missing.text();
		expect(JSON.parse(missingText).code).toBe("daily_spend_cap_required");
		expect(missingText.includes(STREAM_KEY)).toBe(false);
		expect(upstreamCalls).toBe(0);
		expect(await messageRows(uncappedConversation)).toEqual([]);

		const unpricedId = await createGateway(seed.masterUser.token, "CLN-204 Unpriced");
		await db.deleteFrom("ai_gateway_price").where("gateway_id", "=", unpricedId).execute();
		const unpricedConversation = await openConversation(seed.masterUser.token, unpricedId);
		installUpstream(200, [`${openaiDelta("no")}data: [DONE]\n\n`]);
		const unpriced = await postMessage(seed.masterUser.token, unpricedConversation, "No price");
		expect(unpriced.status).toBe(403);
		const unpricedText = await unpriced.text();
		expect(JSON.parse(unpricedText).code).toBe("model_price_missing");
		expect(unpricedText.includes(STREAM_KEY)).toBe(false);
		expect(upstreamCalls).toBe(0);
		expect(await messageRows(unpricedConversation)).toEqual([]);
	});

	test("stream redacts the provider key across frames", async () => {
		const { seed, conversationId } = await readyConversation("CLN-204 Redact");
		const cut = Math.floor(STREAM_KEY.length / 2);
		const left = STREAM_KEY.slice(0, cut);
		const right = STREAM_KEY.slice(cut);
		installUpstream(200, [
			openaiDelta(`A${left}`),
			`${openaiDelta(`${right}B`)}data: [DONE]\n\n`,
		]);
		const streamed = await postMessage(seed.masterUser.token, conversationId, "Echo carefully");
		expect(streamed.status).toBe(200);
		const text = await streamed.text();
		const tokens = parseSse(text)
			.filter(event => event.event === "token")
			.map(event => (JSON.parse(event.data) as { text?: string }).text ?? "");
		expect(tokens.join("")).toBe("AB");
		expect(text.includes(STREAM_KEY)).toBe(false);
		expect(text.includes(left)).toBe(false);
		expect(text.includes(right)).toBe(false);
		const saved = await messageRows(conversationId);
		const assistant = saved.find(row => row.role === "assistant");
		expect(assistant?.body).toBe("AB");
		expect(assistant?.status).toBe("complete");
		expect(saved.map(row => row.body).join("\n").includes(STREAM_KEY)).toBe(false);
	});

	test("an oversized unterminated SSE frame is dropped", async () => {
		const { seed, conversationId } = await readyConversation("CLN-204 Bound");
		installUpstream(200, ["x".repeat(MAX_PENDING_SSE_CHARS + 1)]);
		const streamed = await postMessage(seed.masterUser.token, conversationId, "Too big");
		expect(streamed.status).toBe(200);
		const text = await streamed.text();
		expect(parseSse(text).map(event => event.event)).toEqual(["error"]);
		expect(JSON.parse(parseSse(text)[0]?.data ?? "{}")).toEqual({ code: "stream_failed" });
		expect(text.includes(STREAM_KEY)).toBe(false);
		expect((await messageRows(conversationId)).some(row => row.role === "assistant")).toBe(false);

		const { seed: splitSeed, conversationId: splitId } = await readyConversation("CLN-204 Fragments");
		const frame = `${openaiDelta("Split ok")}data: [DONE]\n\n`;
		const mid = Math.floor(frame.length / 2);
		installUpstream(200, [frame.slice(0, mid), frame.slice(mid)]);
		const split = await postMessage(splitSeed.masterUser.token, splitId, "Split the frame");
		expect(split.status).toBe(200);
		const splitText = await split.text();
		const events = parseSse(splitText);
		expect(events.some(event => event.event === "token" && event.data.includes("Split ok"))).toBe(true);
		expect(events.some(event => event.event === "done")).toBe(true);
		expect(splitText.includes(STREAM_KEY)).toBe(false);
	});

	test("one socket chunk larger than the pending cap still streams complete frames", async () => {
		const { seed, conversationId } = await readyConversation("CLN-204 Wide Chunk");
		const one = openaiDelta("A");
		const count = Math.ceil((MAX_PENDING_SSE_CHARS + 1) / one.length) + 1;
		const blob = `${one.repeat(count)}data: [DONE]\n\n`;
		expect(blob.length).toBeGreaterThan(MAX_PENDING_SSE_CHARS);
		installUpstream(200, [blob]);
		const streamed = await postMessage(seed.masterUser.token, conversationId, "Wide chunk");
		expect(streamed.status).toBe(200);
		const text = await streamed.text();
		expect(text.includes(STREAM_KEY)).toBe(false);
		expect(parseSse(text).some(event => event.event === "done")).toBe(true);
		const saved = await messageRows(conversationId);
		const assistant = saved.find(row => row.role === "assistant");
		expect(assistant?.body).toBe("A".repeat(count));
		expect(assistant?.status).toBe("complete");
	});

	test("assembled assistant output stops at 1 MiB", async () => {
		const seed = await seedOrg({ orgName: "CLN-204 Output Cap" });
		const gatewayId = await createGateway(seed.masterUser.token, "CLN-204 Output Cap", {
			daily_spend_cap: 6,
		});
		const conversationId = await openConversation(seed.masterUser.token, gatewayId);
		const piece = "a".repeat(32 * 1024);
		const parts = Array.from({ length: 33 }, () => openaiDelta(piece));
		parts.push("data: [DONE]\n\n");
		installUpstream(200, parts);
		const streamed = await postMessage(seed.masterUser.token, conversationId, "Fill the cap");
		expect(streamed.status).toBe(200);
		const text = await streamed.text();
		expect(text.includes(STREAM_KEY)).toBe(false);
		const events = parseSse(text);
		expect(events.some(event => event.event === "done")).toBe(false);
		expect(events.at(-1)?.event).toBe("error");
		expect(JSON.parse(events.at(-1)?.data ?? "{}")).toEqual({ code: "incomplete" });
		const saved = await messageRows(conversationId);
		const assistant = saved.find(row => row.role === "assistant");
		expect(assistant?.status).toBe("incomplete");
		expect(assistant?.body.length).toBe(MAX_ASSEMBLED_CHARS);
		expect(assistant?.body.includes(STREAM_KEY)).toBe(false);

		const db = await getDB();
		const usage = await db
			.selectFrom("ai_gateway_usage")
			.select(["estimated_cost", "status"])
			.where("gateway_id", "=", gatewayId)
			.execute();
		expect(usage).toHaveLength(1);
		expect(usage[0]?.status).toBe("error");
		expect(Number(usage[0]?.estimated_cost)).toBe(6);
	});

	test("closing the generator keeps the partial reply", async () => {
		const { seed, conversationId } = await readyConversation("CLN-204 Return");
		allowProviderHost();
		setByokAgentFetchForTests(async (url, init) => {
			const headers = new Headers(init.headers ?? undefined);
			const raw = typeof init.body === "string" ? init.body : "";
			const authorized = headers.get("authorization") === `Bearer ${STREAM_KEY}`;
			const hidden = !raw.includes(STREAM_KEY) && url.includes("/chat/completions");
			if (!authorized || !hidden || init.method !== "POST") {
				return new Response("{}", { status: 500, headers: { "content-type": "application/json" } });
			}
			const encoder = new TextEncoder();
			return new Response(
				new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(encoder.encode(openaiDelta("Kept partial")));
					},
				}),
				{ status: 200, headers: { "content-type": "text/event-stream" } },
			);
		});
		const events = await ByokAgentService.openStream(
			{
				userId: seed.masterUser.id,
				orgId: seed.org.id,
				roleId: seed.roles.master.id,
				roleName: "Org Admin",
			},
			conversationId,
			{ body: "Stay" },
		);
		const first = await events.next();
		expect(first.done).toBe(false);
		expect(first.value).toEqual({ event: "token", text: "Kept partial" });
		await events.return(undefined);
		const rows = await messageRows(conversationId);
		expect(rows.map(row => [row.role, row.body, row.status])).toEqual([
			["user", "Stay", "complete"],
			["assistant", "Kept partial", "incomplete"],
		]);
		expect(rows.map(row => row.body).join("\n").includes(STREAM_KEY)).toBe(false);
	});

	test("cancelling the response keeps the partial reply", async () => {
		const { seed, conversationId } = await readyConversation("CLN-204 Cancel");
		let aborted = false;
		allowProviderHost();
		setByokAgentFetchForTests(async (url, init) => {
			const headers = new Headers(init.headers ?? undefined);
			const raw = typeof init.body === "string" ? init.body : "";
			const authorized = headers.get("authorization") === `Bearer ${STREAM_KEY}`;
			const hidden = !raw.includes(STREAM_KEY) && url.includes("/chat/completions");
			if (!authorized || !hidden || init.method !== "POST") {
				return new Response("{}", { status: 500, headers: { "content-type": "application/json" } });
			}
			const encoder = new TextEncoder();
			return new Response(
				new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(encoder.encode(openaiDelta("Kept partial")));
						const close = () => {
							try {
								controller.close();
							} catch {
								// Already closed by the reader cancel.
							}
						};
						const timer = setTimeout(close, 1500);
						const stop = () => {
							aborted = true;
							clearTimeout(timer);
							close();
						};
						if (init.signal?.aborted) stop();
						else init.signal?.addEventListener("abort", stop, { once: true });
					},
				}),
				{ status: 200, headers: { "content-type": "text/event-stream" } },
			);
		});
		const streamed = await postMessage(seed.masterUser.token, conversationId, "Stay on the wire");
		expect(streamed.status).toBe(200);
		const reader = streamed.raw.body?.getReader();
		expect(reader).toBeTruthy();
		const first = await reader!.read();
		const chunk = new TextDecoder().decode(first.value);
		expect(chunk.includes("Kept partial")).toBe(true);
		expect(chunk.includes(STREAM_KEY)).toBe(false);
		await reader!.cancel();
		let assistant: { body: string; status: string } | undefined;
		for (let attempt = 0; attempt < 40; attempt += 1) {
			const rows = await messageRows(conversationId);
			assistant = rows.find(row => row.role === "assistant");
			if (assistant) break;
			await new Promise(resolve => setTimeout(resolve, 25));
		}
		expect(assistant?.body).toBe("Kept partial");
		expect(assistant?.status).toBe("incomplete");
		expect(aborted).toBe(true);
	});

	test("deleting a gateway keeps the transcript", async () => {
		const { seed, conversationId, gatewayId } = await readyConversation("CLN-204 Retain");
		installUpstream(200, [`${openaiDelta("Kept.")}data: [DONE]\n\n`]);
		const streamed = await postMessage(seed.masterUser.token, conversationId, "Remember this");
		expect(streamed.status).toBe(200);
		expect((await streamed.text()).includes(STREAM_KEY)).toBe(false);

		const deleted = await testRequest(`/api/ai/gateways/${gatewayId}`, {
			method: "DELETE",
			token: seed.masterUser.token,
		});
		expect(deleted.status).toBe(204);

		const own = await testRequest(`/api/ai/agent/conversations/${conversationId}`, {
			token: seed.masterUser.token,
		});
		expect(own.status).toBe(200);
		const ownText = await own.text();
		const detail = JSON.parse(ownText) as {
			conversation: { gateway_id: string | null };
			messages: Array<{ role: string; body: string; status: string }>;
		};
		expect(detail.conversation.gateway_id).toBe(null);
		expect(detail.messages.map(message => [message.role, message.body, message.status])).toEqual([
			["user", "Remember this", "complete"],
			["assistant", "Kept.", "complete"],
		]);
		expect(ownText.includes(STREAM_KEY)).toBe(false);

		installUpstream(200, [`${openaiDelta("no")}data: [DONE]\n\n`]);
		const refused = await postMessage(seed.masterUser.token, conversationId, "Gateway is gone");
		expect(refused.status).toBe(409);
		const refusedText = await refused.text();
		expect(JSON.parse(refusedText).code).toBe("no_key");
		expect(refusedText.includes(STREAM_KEY)).toBe(false);
		expect(upstreamCalls).toBe(0);
		expect((await messageRows(conversationId)).filter(row => row.role === "user")).toHaveLength(1);
	});
});
