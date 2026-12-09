import { afterEach, describe, expect, test } from "bun:test";

import { setBrokerFetchForTests } from "@/services/broker/broker.service";

import { seedOrg } from "../helpers/db";
import { testRequest } from "../helpers/request";

const KEY = Buffer.alloc(32, 11).toString("base64");

afterEach(() => {
	setBrokerFetchForTests(null);
	delete process.env.ENVSYNC_BROKER_DATA_KEY;
});

describe("AI gateway", () => {
	test("forwards chat completions with the provider key and records tokens, cost, and a session", async () => {
		process.env.ENVSYNC_BROKER_DATA_KEY = KEY;
		const seed = await seedOrg({ orgName: "Gateway Org" });
		const secret = "sk-gateway-secret";
		let seenUrl = "";
		let seenAuthorization = "";
		setBrokerFetchForTests(async (url, init) => {
			seenUrl = url;
			seenAuthorization = new Headers(init?.headers).get("authorization") ?? "";
			return new Response(JSON.stringify({
				id: "chatcmpl-1",
				model: "gpt-test",
				choices: [{ message: { role: "assistant", content: "ok" } }],
				usage: { prompt_tokens: 1000, completion_tokens: 0 },
			}), { status: 200, headers: { "content-type": "application/json" } });
		});

		const created = await testRequest("/api/ai/providers", {
			method: "POST",
			token: seed.masterUser.token,
			body: {
				name: "OpenAI Production",
				base_url: "https://api.openai.com/v1",
				auth_type: "bearer",
				credential: secret,
				allowed_models: ["gpt-test"],
				price_in_per_million: "5.0000",
				price_out_per_million: "15.0000",
				auth_group: "Engineering",
			},
		});
		expect(created.status).toBe(201);
		const provider = await created.json() as { id: string };
		expect(JSON.stringify(provider).includes(secret)).toBe(false);

		const session = await testRequest("/api/ai/sessions", {
			method: "POST",
			token: seed.masterUser.token,
			body: { service_ids: [provider.id], label: "Dana Developer" },
		});
		expect(session.status).toBe(201);
		const opened = await session.json() as { token: string };

		const chat = await testRequest("/api/ai/v1/chat/completions", {
			method: "POST",
			token: opened.token,
			headers: { "x-envsync-provider": "OpenAI Production" },
			body: { model: "gpt-test", messages: [{ role: "user", content: "hi" }] },
		});
		expect(chat.status).toBe(200);
		const completion = await chat.json() as { id: string; usage: { prompt_tokens: number } };
		expect(completion.id).toBe("chatcmpl-1");
		expect(completion.usage.prompt_tokens).toBe(1000);
		expect(seenUrl).toBe("https://api.openai.com/v1/chat/completions");
		expect(seenAuthorization).toBe(`Bearer ${secret}`);
		expect(JSON.stringify(completion).includes(secret)).toBe(false);

		const blocked = await testRequest("/api/ai/v1/chat/completions", {
			method: "POST",
			token: opened.token,
			body: { model: "other-model", messages: [] },
		});
		expect(blocked.status).toBe(403);
		expect((await blocked.json()).code).toBe("BROKER_MODEL_DENIED");

		const usage = await testRequest("/api/ai/usage", { token: seed.masterUser.token });
		expect(usage.status).toBe(200);
		const usageBody = await usage.json() as {
			totals: { requests: number; tokens_in: number; cost_usd: string };
			by_provider: Array<{ provider: string; cost_usd: string }>;
		};
		expect(usageBody.totals.requests).toBe(1);
		expect(usageBody.totals.tokens_in).toBe(1000);
		expect(usageBody.totals.cost_usd).toBe("0.0050");
		expect(usageBody.by_provider[0]?.provider).toBe("OpenAI Production");

		const sessions = await testRequest("/api/ai/access-logs", {
			token: seed.masterUser.token,
			query: { view: "sessions" },
		});
		expect(sessions.status).toBe(200);
		const sessionBody = await sessions.json() as {
			sessions: Array<{ requests: number; actor_label: string; reason: string; model_count: number }>;
		};
		expect(sessionBody.sessions[0]?.requests).toBe(2);
		expect(sessionBody.sessions[0]?.model_count).toBe(2);
		expect(sessionBody.sessions[0]?.reason).toBe("model is not allowed");
		expect(JSON.stringify(sessionBody).includes(secret)).toBe(false);
	});
});
