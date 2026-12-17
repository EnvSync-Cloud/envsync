import { afterEach, describe, expect, test } from "bun:test";

import { setProviderHostResolverForTests } from "@/helpers/provider-url";
import { setByokAgentFetchForTests } from "@/services/byok-agent.service";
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

function gatewayBody(name: string) {
	return {
		name,
		provider: "openai",
		base_url: "https://api.openai.com/v1",
		allowed_models: ["gpt-4o-mini"],
		provider_key: STREAM_KEY,
		daily_spend_cap: 25,
		prices: [{ model: "gpt-4o-mini", input_per_million: 0, output_per_million: 0 }],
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

async function readyConversation(orgName: string) {
	setProviderHostResolverForTests(async () => ["93.184.216.34"]);
	const seed = await seedOrg({ orgName });
	const created = await testRequest("/api/ai/gateways", {
		method: "POST",
		token: seed.masterUser.token,
		body: gatewayBody(orgName),
	});
	expect(created.status).toBe(201);
	const createdText = await created.text();
	expect(createdText.includes(STREAM_KEY)).toBe(false);
	const gatewayId = JSON.parse(createdText).gateway.id as string;
	const stored = await testRequest("/api/ai/agent/conversations", {
		method: "POST",
		token: seed.masterUser.token,
		body: { gateway_id: gatewayId, title: "Stream thread" },
	});
	expect(stored.status).toBe(201);
	const conversationId = JSON.parse(await stored.text()).conversation.id as string;
	return { seed, conversationId };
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
});
