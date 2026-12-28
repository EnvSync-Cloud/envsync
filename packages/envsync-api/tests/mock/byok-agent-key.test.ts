import { afterEach, describe, expect, test } from "bun:test";

import { setProviderHostResolverForTests } from "@/helpers/provider-url";
import { setByokAgentFetchForTests } from "@/services/byok-agent.service";
import { FeatureFlagsService, FeatureFlagsTestOverrides } from "@/services/feature-flags.service";
import { getDB, seedOrg, seedUser } from "../helpers/db";
import { testRequest } from "../helpers/request";

/**
 * CLN-201 proofs. Sentinels are long so a key_hint (last 4 characters) cannot
 * satisfy an assertion that the full key is absent.
 */
const PROBE_KEY = "sk-sentinel-cln201-probe-key";
const HINT_KEY = "sk-sentinel-cln201-hint-only";

let upstreamCalls = 0;

function installUpstream(status = 200, body: Record<string, unknown> = {}) {
	upstreamCalls = 0;
	setProviderHostResolverForTests(async () => ["93.184.216.34"]);
	setByokAgentFetchForTests(async () => {
		upstreamCalls += 1;
		return new Response(JSON.stringify(body), {
			status,
			headers: { "content-type": "application/json" },
		});
	});
}

afterEach(() => {
	setByokAgentFetchForTests(null);
	setProviderHostResolverForTests(null);
	FeatureFlagsService.resetForTests();
	FeatureFlagsTestOverrides.client = null;
	upstreamCalls = 0;
});

function gatewayBody(name: string, providerKey: string) {
	return {
		name,
		provider: "openai",
		base_url: "https://api.openai.com/v1",
		allowed_models: ["gpt-4o-mini"],
		provider_key: providerKey,
		daily_spend_cap: 25,
		prices: [{ model: "gpt-4o-mini", input_per_million: 0.15, output_per_million: 0.6 }],
	};
}

describe("byok agent key", () => {
	test("probe with no gateway does not call upstream", async () => {
		installUpstream(200, { provider_key: PROBE_KEY });
		const seed = await seedOrg({ orgName: "CLN-201 No Gateway" });
		const missing = await testRequest("/api/ai/agent/probe", {
			method: "POST",
			token: seed.masterUser.token,
			body: {},
		});
		expect(missing.status).toBe(409);
		const missingText = await missing.text();
		expect(JSON.parse(missingText).code).toBe("no_key");
		expect(upstreamCalls).toBe(0);
		expect(missingText.includes(PROBE_KEY)).toBe(false);

		const created = await testRequest("/api/ai/gateways", {
			method: "POST",
			token: seed.masterUser.token,
			body: gatewayBody("Broken key", PROBE_KEY),
		});
		expect(created.status).toBe(201);
		const createdText = await created.text();
		expect(createdText.includes(PROBE_KEY)).toBe(false);
		const gatewayId = JSON.parse(createdText).gateway.id as string;
		const db = await getDB();
		await db
			.updateTable("ai_gateway")
			.set({ key_ciphertext: "not-a-sealed-key" })
			.where("id", "=", gatewayId)
			.execute();

		upstreamCalls = 0;
		const broken = await testRequest("/api/ai/agent/probe", {
			method: "POST",
			token: seed.masterUser.token,
			body: {},
		});
		expect(broken.status).toBe(409);
		const brokenText = await broken.text();
		expect(JSON.parse(brokenText).code).toBe("no_key");
		expect(upstreamCalls).toBe(0);
		expect(brokenText.includes(PROBE_KEY)).toBe(false);
	});

	test("probe maps 401 and 429 and hides the key", async () => {
		installUpstream(401, { error: PROBE_KEY, provider_key: PROBE_KEY });
		const seed = await seedOrg({ orgName: "CLN-201 Probe Map" });
		const created = await testRequest("/api/ai/gateways", {
			method: "POST",
			token: seed.masterUser.token,
			body: gatewayBody("Mapped", PROBE_KEY),
		});
		expect(created.status).toBe(201);
		const gatewayId = JSON.parse(await created.text()).gateway.id as string;

		const unauthorized = await testRequest("/api/ai/agent/probe", {
			method: "POST",
			token: seed.masterUser.token,
			body: { gateway_id: gatewayId },
		});
		expect(unauthorized.status).toBe(422);
		const unauthorizedText = await unauthorized.text();
		expect(JSON.parse(unauthorizedText).code).toBe("invalid_key");
		expect(unauthorizedText.includes(PROBE_KEY)).toBe(false);
		expect(unauthorizedText.includes("provider_key")).toBe(false);
		expect(upstreamCalls).toBe(1);

		installUpstream(429, { error: PROBE_KEY, provider_key: PROBE_KEY });
		const limited = await testRequest("/api/ai/agent/probe", {
			method: "POST",
			token: seed.masterUser.token,
			body: { gateway_id: gatewayId },
		});
		expect(limited.status).toBe(429);
		const limitedText = await limited.text();
		expect(JSON.parse(limitedText).code).toBe("rate_limited");
		expect(limitedText.includes(PROBE_KEY)).toBe(false);
		expect(limitedText.includes("provider_key")).toBe(false);
		expect(upstreamCalls).toBe(1);

		installUpstream(200, { id: "models", provider_key: PROBE_KEY, key: PROBE_KEY });
		const ok = await testRequest("/api/ai/agent/probe", {
			method: "POST",
			token: seed.masterUser.token,
			body: { gateway_id: gatewayId },
		});
		expect(ok.status).toBe(200);
		const okText = await ok.text();
		expect(JSON.parse(okText).code).toBe("ok");
		expect(okText.includes(PROBE_KEY)).toBe(false);
		expect(okText.includes("provider_key")).toBe(false);
		expect(upstreamCalls).toBe(1);
	});

	test("probe refuses a member who cannot use the gateway", async () => {
		installUpstream(200, { provider_key: PROBE_KEY });
		const seed = await seedOrg({ orgName: "CLN-201 Forbidden" });
		const created = await testRequest("/api/ai/gateways", {
			method: "POST",
			token: seed.masterUser.token,
			body: gatewayBody("Forbidden", PROBE_KEY),
		});
		expect(created.status).toBe(201);
		const developer = await seedUser(seed.org.id, seed.roles.developer.id);
		upstreamCalls = 0;
		const refused = await testRequest("/api/ai/agent/probe", {
			method: "POST",
			token: developer.token,
			body: {},
		});
		expect(refused.status).toBe(403);
		const refusedText = await refused.text();
		expect(JSON.parse(refusedText).code).toBe("ai_agent_forbidden");
		expect(upstreamCalls).toBe(0);
		expect(refusedText.includes(PROBE_KEY)).toBe(false);
	});

	test("create gateway returns a hint only", async () => {
		setProviderHostResolverForTests(async () => ["93.184.216.34"]);
		const seed = await seedOrg({ orgName: "CLN-201 Hint" });
		const created = await testRequest("/api/ai/gateways", {
			method: "POST",
			token: seed.masterUser.token,
			body: gatewayBody("Hint only", HINT_KEY),
		});
		expect(created.status).toBe(201);
		const createdText = await created.text();
		const createdBody = JSON.parse(createdText) as { gateway: { id: string; key_hint: string } };
		expect(createdBody.gateway.key_hint).toBe(HINT_KEY.slice(-4));
		expect(createdText.includes(HINT_KEY)).toBe(false);
		expect(createdText.includes("provider_key")).toBe(false);

		const fetched = await testRequest(`/api/ai/gateways/${createdBody.gateway.id}`, {
			token: seed.masterUser.token,
		});
		expect(fetched.status).toBe(200);
		const fetchedText = await fetched.text();
		const fetchedBody = JSON.parse(fetchedText) as { gateway: Record<string, unknown> };
		expect(fetchedBody.gateway.key_hint).toBe(HINT_KEY.slice(-4));
		expect("provider_key" in fetchedBody.gateway).toBe(false);
		expect(fetchedText.includes("provider_key")).toBe(false);
		expect(fetchedText.includes(HINT_KEY)).toBe(false);
	});

	test("several gateways wait for a choice and the conversation stores gateway_id", async () => {
		installUpstream(200, { provider_key: PROBE_KEY });
		const seed = await seedOrg({ orgName: "CLN-201 Conversations" });
		const first = await testRequest("/api/ai/gateways", {
			method: "POST",
			token: seed.masterUser.token,
			body: gatewayBody("Primary", PROBE_KEY),
		});
		const second = await testRequest("/api/ai/gateways", {
			method: "POST",
			token: seed.masterUser.token,
			body: gatewayBody("Secondary", HINT_KEY),
		});
		expect(first.status).toBe(201);
		expect(second.status).toBe(201);
		const firstId = JSON.parse(await first.text()).gateway.id as string;
		const secondId = JSON.parse(await second.text()).gateway.id as string;

		upstreamCalls = 0;
		const choice = await testRequest("/api/ai/agent/probe", {
			method: "POST",
			token: seed.masterUser.token,
			body: {},
		});
		expect(choice.status).toBe(200);
		const choiceText = await choice.text();
		const choiceBody = JSON.parse(choiceText) as {
			code: string;
			gateways: Array<{ name: string; key_hint: string }>;
		};
		expect(choiceBody.code).toBe("select_gateway");
		expect(upstreamCalls).toBe(0);
		expect(choiceText.includes(PROBE_KEY)).toBe(false);
		expect(choiceText.includes(HINT_KEY)).toBe(false);
		expect(choiceBody.gateways.map(gateway => gateway.name).sort()).toEqual(["Primary", "Secondary"]);
		expect(choiceBody.gateways.map(gateway => gateway.key_hint).sort()).toEqual(["-key", "only"]);

		const missing = await testRequest("/api/ai/agent/conversations", {
			method: "POST",
			token: seed.masterUser.token,
			body: { title: "Needs a gateway" },
		});
		expect(missing.status).toBe(422);

		const stored = await testRequest("/api/ai/agent/conversations", {
			method: "POST",
			token: seed.masterUser.token,
			body: { gateway_id: secondId, title: "Secondary thread" },
		});
		expect(stored.status).toBe(201);
		const storedText = await stored.text();
		const conversation = JSON.parse(storedText).conversation as {
			id: string;
			gateway_id: string;
			project_id: string | null;
		};
		expect(conversation.gateway_id).toBe(secondId);
		expect(conversation.project_id).toBeNull();
		expect(storedText.includes(PROBE_KEY)).toBe(false);
		expect(storedText.includes(HINT_KEY)).toBe(false);

		const db = await getDB();
		const row = await db
			.selectFrom("byok_conversation")
			.selectAll()
			.where("id", "=", conversation.id)
			.executeTakeFirstOrThrow();
		expect(row.gateway_id).toBe(secondId);
		expect(row.project_id).toBeNull();
		expect(row.member_id).toBe(seed.masterUser.id);
		expect(JSON.stringify(row).includes(PROBE_KEY)).toBe(false);
		expect(JSON.stringify(row).includes(HINT_KEY)).toBe(false);

		const only = await seedOrg({ orgName: "CLN-201 One Gateway" });
		const single = await testRequest("/api/ai/gateways", {
			method: "POST",
			token: only.masterUser.token,
			body: gatewayBody("Only", PROBE_KEY),
		});
		expect(single.status).toBe(201);
		const onlyId = JSON.parse(await single.text()).gateway.id as string;
		const auto = await testRequest("/api/ai/agent/conversations", {
			method: "POST",
			token: only.masterUser.token,
			body: {},
		});
		expect(auto.status).toBe(201);
		const autoBody = JSON.parse(await auto.text()).conversation as { gateway_id: string; project_id: string | null };
		expect(autoBody.gateway_id).toBe(onlyId);
		expect(autoBody.project_id).toBeNull();
		expect(firstId).not.toBe(secondId);
	});

	test("live explicit off closes probe", async () => {
		FeatureFlagsTestOverrides.client = {
			listFlags: async () => [],
			evaluateIdentity: async () => ({
				agent_chat: { enabled: false, variant: null, defaulted: false },
			}),
		};
		FeatureFlagsService.resetForTests();
		const seed = await seedOrg({ orgName: "Agent chat flag off" });
		const closed = await testRequest("/api/ai/agent/probe", {
			method: "POST",
			token: seed.masterUser.token,
			body: {},
		});
		expect(closed.status).toBe(403);
		expect(JSON.parse(await closed.text()).code).toBe("FEATURE_FLAG_DISABLED");
	});
});
