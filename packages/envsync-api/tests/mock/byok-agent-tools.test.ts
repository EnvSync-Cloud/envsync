import { afterEach, describe, expect, test } from "bun:test";
import { sql } from "kysely";

import { setProviderHostResolverForTests } from "@/helpers/provider-url";
import { AppService } from "@/services/app.service";
import { setByokAgentFetchForTests } from "@/services/byok-agent.service";
import { publicToolCallFromStored } from "@/services/byok-agent-tools";
import { getDB, seedApp, seedEnvType, seedOrg, seedUser } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";

/**
 * CLN-206 proofs. Sentinels are long so a key hint cannot satisfy an assertion
 * that the full value is absent from the JSON and the SSE frames.
 */
const PROVIDER_KEY = "sk-sentinel-cln206-provider-key";
const SECRET_VALUE = "sk-sentinel-cln206-project-secret";

const BLOCKED_KEYS = new Set([
	"secret",
	"secrets",
	"public_key",
	"private_key",
	"provider_key",
	"password",
	"token",
	"ciphertext",
	"metadata",
]);

let upstreamCalls = 0;
let upstreamBodies: string[] = [];

function toolFrame(calls: Array<{ id: string; name: string; arguments: string }>, usage = true) {
	return `data: ${JSON.stringify({
		choices: [{
			index: 0,
			delta: {
				tool_calls: calls.map((call, index) => ({
					index,
					id: call.id,
					type: "function",
					function: { name: call.name, arguments: call.arguments },
				})),
			},
			finish_reason: "tool_calls",
		}],
		...(usage ? { usage: { prompt_tokens: 0, completion_tokens: 0 } } : {}),
		provider_key: PROVIDER_KEY,
		secret: SECRET_VALUE,
	})}\n\n`;
}

function sseBody(parts: string[]) {
	const encoder = new TextEncoder();
	return new ReadableStream<Uint8Array>({
		pull(controller) {
			const next = parts.shift();
			if (next !== undefined) {
				controller.enqueue(encoder.encode(next));
				return;
			}
			controller.close();
		},
	});
}

function followUpSse() {
	return [
		`data: ${JSON.stringify({
			choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }],
			usage: { prompt_tokens: 1, completion_tokens: 1 },
		})}\n\n`,
		"data: [DONE]\n\n",
	];
}

function installUpstream(parts: string[]) {
	upstreamCalls = 0;
	upstreamBodies = [];
	const first = [...parts];
	setProviderHostResolverForTests(async () => ["93.184.216.34"]);
	setByokAgentFetchForTests(async (url, init) => {
		upstreamCalls += 1;
		const headers = new Headers(init.headers ?? undefined);
		const raw = typeof init.body === "string" ? init.body : "";
		upstreamBodies.push(raw);
		const authorized = headers.get("authorization") === `Bearer ${PROVIDER_KEY}`;
		const hidden = !raw.includes(PROVIDER_KEY) && !raw.includes(SECRET_VALUE) && url.includes("/chat/completions");
		if (!authorized || !hidden || init.method !== "POST") {
			return new Response("{}", { status: 500, headers: { "content-type": "application/json" } });
		}
		const payload = upstreamCalls === 1 ? first : followUpSse();
		return new Response(sseBody(payload), {
			status: 200,
			headers: { "content-type": "text/event-stream" },
		});
	});
}

afterEach(() => {
	setByokAgentFetchForTests(null);
	setProviderHostResolverForTests(null);
	upstreamCalls = 0;
	upstreamBodies = [];
});

function gatewayBody(name: string, dailySpendCap = 25) {
	return {
		provider: "openai",
		base_url: "https://api.openai.com/v1",
		allowed_models: ["gpt-4o-mini"],
		provider_key: PROVIDER_KEY,
		daily_spend_cap: dailySpendCap,
		prices: [{ model: "gpt-4o-mini", input_per_million: 0.15, output_per_million: 0.6 }],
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

function hasBlockedKey(value: unknown): boolean {
	if (!value || typeof value !== "object") return false;
	if (Array.isArray(value)) return value.some(item => hasBlockedKey(item));
	return Object.entries(value).some(([key, child]) => BLOCKED_KEYS.has(key) || hasBlockedKey(child));
}

function assertNoSecret(raw: string) {
	expect(raw.includes(SECRET_VALUE)).toBe(false);
	expect(raw.includes(PROVIDER_KEY)).toBe(false);
	expect(raw.includes("public_key")).toBe(false);
	expect(raw.includes("private_key")).toBe(false);
	expect(raw.includes("\"secret\"")).toBe(false);
	for (const frame of parseSse(raw)) {
		if (!frame.data) continue;
		expect(hasBlockedKey(JSON.parse(frame.data))).toBe(false);
	}
}

function toolPayloads(raw: string) {
	return parseSse(raw)
		.filter(frame => frame.event === "tool")
		.map(frame => JSON.parse(frame.data).tool as {
			name: string;
			status: string;
			code: string | null;
			project: { id: string; name: string; environments: string[] } | null;
			projects: Array<{ id: string; name: string; environments: string[] }> | null;
		});
}

async function createGateway(token: string, name: string, dailySpendCap = 25) {
	setProviderHostResolverForTests(async () => ["93.184.216.34"]);
	const created = await testRequest("/api/ai/gateways", {
		method: "POST",
		token,
		body: gatewayBody(name, dailySpendCap),
	});
	expect(created.status).toBe(201);
	const createdText = await created.text();
	expect(createdText.includes(PROVIDER_KEY)).toBe(false);
	expect(createdText.includes(SECRET_VALUE)).toBe(false);
	return JSON.parse(createdText).gateway.id as string;
}

async function openConversation(token: string, gatewayId: string) {
	const stored = await testRequest("/api/ai/agent/conversations", {
		method: "POST",
		token,
		body: { gateway_id: gatewayId, title: "Project tools" },
	});
	expect(stored.status).toBe(201);
	const storedText = await stored.text();
	expect(storedText.includes(PROVIDER_KEY)).toBe(false);
	return JSON.parse(storedText).conversation.id as string;
}

async function plantSecret(appId: string) {
	const db = await getDB();
	await db
		.updateTable("app")
		.set({
			public_key: SECRET_VALUE,
			private_key: SECRET_VALUE,
			description: SECRET_VALUE,
			metadata: { secret: SECRET_VALUE },
		})
		.where("id", "=", appId)
		.execute();
}

describe("byok agent tools", () => {
	test("stored tool_call rows stay readable as one card or many", () => {
		const card = {
			id: "call-1",
			name: "list_projects",
			status: "complete",
			code: null,
			project: null,
			projects: [{ id: "p1", name: "Home", environments: ["production"] }],
		};
		const second = { ...card, id: "call-2", name: "get_project", projects: null, project: { id: "p1", name: "Home", environments: ["production"] } };
		const one = publicToolCallFromStored(card);
		expect(Array.isArray(one)).toBe(false);
		expect(one && !Array.isArray(one) ? one.name : "").toBe("list_projects");
		const many = publicToolCallFromStored([card, second]);
		expect(Array.isArray(many)).toBe(true);
		if (Array.isArray(many)) expect(many.map(item => item.name).sort()).toEqual(["get_project", "list_projects"]);
		const asText = publicToolCallFromStored(JSON.stringify([card, second]));
		expect(Array.isArray(asText)).toBe(true);
		if (Array.isArray(asText)) expect(asText).toHaveLength(2);
		const legacyObject = publicToolCallFromStored(JSON.stringify(card));
		expect(legacyObject && !Array.isArray(legacyObject) ? legacyObject.id : "").toBe("call-1");
	});

	test("list projects card has no secret", async () => {
		const seed = await seedOrg({ orgName: "CLN-206 List" });
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const app = await seedApp(seed.org.id, { name: "Home Ledger", description: SECRET_VALUE });
		await plantSecret(app.id);
		await seedEnvType(seed.org.id, app.id, { name: "production" });
		const gatewayId = await createGateway(seed.masterUser.token, "CLN-206 List Gateway");
		const conversationId = await openConversation(seed.masterUser.token, gatewayId);

		installUpstream([`${toolFrame([{ id: "call-list", name: "list_projects", arguments: "{}" }])}data: [DONE]\n\n`]);
		const streamed = await testRequest(`/api/ai/agent/conversations/${conversationId}/messages`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { body: "List the projects" },
		});
		expect(streamed.status).toBe(200);
		const text = await streamed.text();
		assertNoSecret(text);
		const tools = toolPayloads(text);
		expect(tools.map(tool => tool.status)).toEqual(["running", "complete"]);
		expect(tools[1]?.name).toBe("list_projects");
		expect(tools[1]?.code).toBeNull();
		const listed = tools[1]?.projects ?? [];
		expect(listed.map(project => project.name)).toContain("Home Ledger");
		const home = listed.find(project => project.name === "Home Ledger");
		expect(home?.id).toBe(app.id);
		expect(home?.environments).toEqual(["production"]);
		expect(upstreamCalls).toBe(2);
		expect(JSON.parse(upstreamBodies[0] ?? "{}").tools).toBeDefined();
		expect(JSON.parse(upstreamBodies[1] ?? "{}").tools).toBeUndefined();
		expect(JSON.parse(upstreamBodies[1] ?? "{}").messages.some((message: { role?: string }) => message.role === "tool")).toBe(true);
		expect(parseSse(text).some(event => event.event === "token" && event.data.includes("ok"))).toBe(true);

		const own = await testRequest(`/api/ai/agent/conversations/${conversationId}`, {
			token: seed.masterUser.token,
		});
		expect(own.status).toBe(200);
		const ownText = await own.text();
		assertNoSecret(ownText);
		const messages = JSON.parse(ownText).messages as Array<{ role: string; tool_call: unknown }>;
		const assistant = messages.find(message => message.role === "assistant");
		expect(hasBlockedKey(assistant?.tool_call)).toBe(false);
		expect(JSON.stringify(assistant?.tool_call).includes("Home Ledger")).toBe(true);
		expect(JSON.stringify(assistant?.tool_call).includes(SECRET_VALUE)).toBe(false);
	});

	test("get project stays in the org", async () => {
		const seed = await seedOrg({ orgName: "CLN-206 Get" });
		const other = await seedOrg({ orgName: "CLN-206 Other Org" });
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const home = await seedApp(seed.org.id, { name: "Home Ledger" });
		await plantSecret(home.id);
		await seedEnvType(seed.org.id, home.id, { name: "staging" });
		const foreign = await seedApp(other.org.id, { name: "Foreign Ledger CLN206" });
		await plantSecret(foreign.id);
		await seedEnvType(other.org.id, foreign.id, { name: "foreign-env" });

		const gatewayId = await createGateway(seed.masterUser.token, "CLN-206 Get Gateway");
		const conversationId = await openConversation(seed.masterUser.token, gatewayId);

		installUpstream([`${toolFrame([{
			id: "call-get",
			name: "get_project",
			arguments: JSON.stringify({ project_id: home.id }),
		}])}data: [DONE]\n\n`]);
		const allowed = await testRequest(`/api/ai/agent/conversations/${conversationId}/messages`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { body: "Read the home project" },
		});
		expect(allowed.status).toBe(200);
		const allowedText = await allowed.text();
		assertNoSecret(allowedText);
		const allowedTools = toolPayloads(allowedText);
		expect(allowedTools.map(tool => tool.status)).toEqual(["running", "complete"]);
		expect(allowedTools[1]?.project?.name).toBe("Home Ledger");
		expect(allowedTools[1]?.project?.id).toBe(home.id);
		expect(allowedTools[1]?.project?.environments).toEqual(["staging"]);
		expect(allowedText.includes("Foreign Ledger CLN206")).toBe(false);
		expect(upstreamCalls).toBe(2);

		installUpstream([`${toolFrame([{
			id: "call-foreign",
			name: "get_project",
			arguments: JSON.stringify({ project_id: foreign.id }),
		}])}data: [DONE]\n\n`]);
		const denied = await testRequest(`/api/ai/agent/conversations/${conversationId}/messages`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { body: "Read the other project" },
		});
		expect(denied.status).toBe(200);
		const deniedText = await denied.text();
		assertNoSecret(deniedText);
		const deniedTools = toolPayloads(deniedText);
		expect(deniedTools.map(tool => tool.status)).toEqual(["running", "error"]);
		expect(deniedTools[1]?.code).toBe("tool_error");
		expect(deniedTools[1]?.project).toBeNull();
		expect(deniedText.includes("Foreign Ledger CLN206")).toBe(false);
		expect(deniedText.includes("foreign-env")).toBe(false);
		expect(upstreamCalls).toBe(1);
	});

	test("writes are not allowed on the read turn", async () => {
		const seed = await seedOrg({ orgName: "CLN-206 Writes" });
		const app = await seedApp(seed.org.id, { name: "Kept Project" });
		const gatewayId = await createGateway(seed.masterUser.token, "CLN-206 Write Gateway");
		const conversationId = await openConversation(seed.masterUser.token, gatewayId);
		const originalCreate = AppService.createApp;
		const originalDelete = AppService.deleteApp;
		let createCalls = 0;
		let deleteCalls = 0;
		AppService.createApp = (async (...args: Parameters<typeof originalCreate>) => {
			createCalls += 1;
			return originalCreate(...args);
		}) as typeof AppService.createApp;
		AppService.deleteApp = (async (...args: Parameters<typeof originalDelete>) => {
			deleteCalls += 1;
			return originalDelete(...args);
		}) as typeof AppService.deleteApp;

		try {
			installUpstream([`${toolFrame([
				{ id: "call-create", name: "create_project", arguments: JSON.stringify({ name: "Should Not Exist" }) },
				{ id: "call-delete", name: "delete_project", arguments: JSON.stringify({ project_id: app.id }) },
			])}data: [DONE]\n\n`]);
			const streamed = await testRequest(`/api/ai/agent/conversations/${conversationId}/messages`, {
				method: "POST",
				token: seed.masterUser.token,
				body: { body: "Create and delete a project" },
			});
			expect(streamed.status).toBe(200);
			const text = await streamed.text();
			assertNoSecret(text);
			const denied = toolPayloads(text).filter(tool => tool.status === "error");
			expect(denied.map(tool => tool.name).sort()).toEqual(["create_project", "delete_project"]);
			expect(denied.every(tool => tool.code === "tool_not_allowed")).toBe(true);
			expect(createCalls).toBe(0);
			expect(deleteCalls).toBe(0);
			expect(upstreamCalls).toBe(1);
			const events = parseSse(text);
			expect(events.some(event => event.event === "error")).toBe(false);
			expect(events.some(event => event.event === "done")).toBe(true);
			const own = await testRequest(`/api/ai/agent/conversations/${conversationId}`, {
				token: seed.masterUser.token,
			});
			expect(own.status).toBe(200);
			const messages = JSON.parse(await own.text()).messages as Array<{ role: string; tool_call: unknown }>;
			const assistant = messages.find(message => message.role === "assistant");
			expect(Array.isArray(assistant?.tool_call)).toBe(true);
			const stored = Array.isArray(assistant?.tool_call) ? assistant.tool_call as Array<{ name?: string }> : [];
			expect(stored.map(card => card.name).sort()).toEqual(["create_project", "delete_project"]);
			const dbKinds = await getDB();
			const kinds = await sql<{ kind: string }>`
				select jsonb_typeof(tool_call) as kind
				from byok_message
				where conversation_id = ${conversationId} and role = 'assistant'
			`.execute(dbKinds);
			expect(kinds.rows.map(row => row.kind)).toEqual(["array"]);
			const db = await getDB();
			const ghost = await db
				.selectFrom("app")
				.select("id")
				.where("name", "=", "Should Not Exist")
				.executeTakeFirst();
			expect(ghost).toBeUndefined();
			const kept = await db.selectFrom("app").select("id").where("id", "=", app.id).executeTakeFirst();
			expect(kept?.id).toBe(app.id);
		} finally {
			AppService.createApp = originalCreate;
			AppService.deleteApp = originalDelete;
		}
	});

	test("provider tool id and name cannot carry the gateway key", async () => {
		const seed = await seedOrg({ orgName: "CLN-206 Tool Identity" });
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const app = await seedApp(seed.org.id, { name: "Home Ledger" });
		const env = await seedEnvType(seed.org.id, app.id, { name: "production" });
		const gatewayId = await createGateway(seed.masterUser.token, "CLN-206 Identity Gateway");
		const conversationId = await openConversation(seed.masterUser.token, gatewayId);
		const poisoned = (label: string) => `id-${PROVIDER_KEY}-${label}`;

		installUpstream([`${toolFrame([
			{ id: poisoned("list"), name: `list_${PROVIDER_KEY}projects`, arguments: "{}" },
			{ id: poisoned("deny"), name: `create_${PROVIDER_KEY}project`, arguments: "{}" },
			{
				id: poisoned("miss"),
				name: `get_${PROVIDER_KEY}project`,
				arguments: JSON.stringify({ project_id: "missing-cln206" }),
			},
		])}data: [DONE]\n\n`]);
		const streamed = await testRequest(`/api/ai/agent/conversations/${conversationId}/messages`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { body: "Use the tools" },
		});
		expect(streamed.status).toBe(200);
		const text = await streamed.text();
		assertNoSecret(text);
		const tools = parseSse(text)
			.filter(frame => frame.event === "tool")
			.map(frame => JSON.parse(frame.data).tool as { id: string; name: string; status: string; code: string | null });
		expect(tools.map(tool => [tool.name, tool.status, tool.code])).toEqual([
			["list_projects", "running", null],
			["list_projects", "complete", null],
			["create_project", "running", null],
			["create_project", "error", "tool_not_allowed"],
			["get_project", "running", null],
			["get_project", "error", "tool_error"],
		]);
		expect(tools.map(tool => tool.id)).toEqual(["id--list", "id--list", "id--deny", "id--deny", "id--miss", "id--miss"]);
		const done = parseSse(text).find(frame => frame.event === "done");
		const doneTools = JSON.parse(done?.data ?? "{}").message.tool_call as Array<{ id: string; name: string }>;
		expect(doneTools.map(tool => tool.name).sort()).toEqual(["create_project", "get_project", "list_projects"]);
		expect(JSON.stringify(doneTools).includes(PROVIDER_KEY)).toBe(false);
		expect(upstreamCalls).toBe(2);

		const db = await getDB();
		await db.updateTable("env_type").set({ name: PROVIDER_KEY }).where("id", "=", env.id).execute();
		installUpstream([`${toolFrame([
			{ id: poisoned("scrub"), name: `list_${PROVIDER_KEY}projects`, arguments: "{}" },
		])}data: [DONE]\n\n`]);
		const scrubbed = await testRequest(`/api/ai/agent/conversations/${conversationId}/messages`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { body: "List again" },
		});
		expect(scrubbed.status).toBe(200);
		const scrubbedText = await scrubbed.text();
		assertNoSecret(scrubbedText);
		const scrubbedTools = parseSse(scrubbedText)
			.filter(frame => frame.event === "tool")
			.map(frame => JSON.parse(frame.data).tool as { id: string; name: string; status: string; code: string | null });
		expect(scrubbedTools.map(tool => [tool.id, tool.name, tool.status, tool.code])).toEqual([
			["id--scrub", "list_projects", "running", null],
			["id--scrub", "list_projects", "error", "tool_error"],
		]);

		const originalEnvs = AppService.getAppEnvTypes;
		AppService.getAppEnvTypes = (async () => {
			throw new Error("boom");
		}) as typeof AppService.getAppEnvTypes;
		try {
			installUpstream([`${toolFrame([
				{ id: poisoned("throw"), name: `list_${PROVIDER_KEY}projects`, arguments: "{}" },
			])}data: [DONE]\n\n`]);
			const thrown = await testRequest(`/api/ai/agent/conversations/${conversationId}/messages`, {
				method: "POST",
				token: seed.masterUser.token,
				body: { body: "List after a tool failure" },
			});
			expect(thrown.status).toBe(200);
			const thrownText = await thrown.text();
			assertNoSecret(thrownText);
			const thrownTools = parseSse(thrownText)
				.filter(frame => frame.event === "tool")
				.map(frame => JSON.parse(frame.data).tool as { id: string; name: string; status: string; code: string | null });
			expect(thrownTools.map(tool => [tool.id, tool.name, tool.status, tool.code])).toEqual([
				["id--throw", "list_projects", "running", null],
				["id--throw", "list_projects", "error", "tool_error"],
			]);
		} finally {
			AppService.getAppEnvTypes = originalEnvs;
		}

		const own = await testRequest(`/api/ai/agent/conversations/${conversationId}`, {
			token: seed.masterUser.token,
		});
		expect(own.status).toBe(200);
		const ownText = await own.text();
		assertNoSecret(ownText);
		const assistants = (JSON.parse(ownText).messages as Array<{ role: string; tool_call: unknown }>)
			.filter(message => message.role === "assistant");
		expect(assistants).toHaveLength(3);
		expect(JSON.stringify(assistants).includes(PROVIDER_KEY)).toBe(false);
		const first = assistants[0]?.tool_call;
		expect(Array.isArray(first)).toBe(true);
		if (Array.isArray(first)) {
			expect(first.map(card => (card as { name?: string }).name).sort()).toEqual([
				"create_project",
				"get_project",
				"list_projects",
			]);
		}
	});

	test("a tool turn without usage bills the daily cap", async () => {
		const seed = await seedOrg({ orgName: "CLN-206 Tool Spend" });
		const gatewayId = await createGateway(seed.masterUser.token, "CLN-206 Tool Spend Gateway", 2);
		const conversationId = await openConversation(seed.masterUser.token, gatewayId);
		installUpstream([`${toolFrame([
			{ id: "call-create", name: "create_project", arguments: "{}" },
		], false)}data: [DONE]\n\n`]);
		const streamed = await testRequest(`/api/ai/agent/conversations/${conversationId}/messages`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { body: "Try a write" },
		});
		expect(streamed.status).toBe(200);
		const text = await streamed.text();
		assertNoSecret(text);
		expect(parseSse(text).some(event => event.event === "done")).toBe(true);
		const db = await getDB();
		const usage = await db
			.selectFrom("ai_gateway_usage")
			.select(["status", "decision_reason", "estimated_cost"])
			.where("gateway_id", "=", gatewayId)
			.execute();
		expect(usage).toHaveLength(1);
		expect(usage[0]?.status).toBe("ok");
		expect(usage[0]?.decision_reason).toBe("usage_missing");
		expect(Number(usage[0]?.estimated_cost)).toBe(2);
		const assistant = await db
			.selectFrom("byok_message")
			.select("id")
			.where("conversation_id", "=", conversationId)
			.where("role", "=", "assistant")
			.executeTakeFirst();
		expect(assistant?.id).toBeTruthy();

		const second = await testRequest(`/api/ai/agent/conversations/${conversationId}/messages`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { body: "Over the cap" },
		});
		expect(second.status).toBe(403);
		expect(JSON.parse(await second.text()).code).toBe("daily_spend_cap_exceeded");
		expect(upstreamCalls).toBe(1);
	});

	test("pin project is private to the member", async () => {
		const seed = await seedOrg({ orgName: "CLN-206 Pin" });
		const app = await seedApp(seed.org.id, { name: "Pinned Ledger" });
		await plantSecret(app.id);
		const otherApp = await seedApp(seed.org.id, { name: "Other Ledger" });
		const gatewayId = await createGateway(seed.masterUser.token, "CLN-206 Pin Gateway");
		const conversationId = await openConversation(seed.masterUser.token, gatewayId);
		const path = `/api/ai/agent/conversations/${conversationId}`;

		const pinned = await testRequest(path, {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { project_id: app.id },
		});
		expect(pinned.status).toBe(200);
		const pinnedText = await pinned.text();
		assertNoSecret(pinnedText);
		expect(JSON.parse(pinnedText).conversation.project_id).toBe(app.id);

		const db = await getDB();
		const stored = await db
			.selectFrom("byok_conversation")
			.select("project_id")
			.where("id", "=", conversationId)
			.executeTakeFirst();
		expect(stored?.project_id).toBe(app.id);

		const other = await seedUser(seed.org.id, seed.roles.manager.id);
		const denied = await testRequest(path, {
			method: "PATCH",
			token: other.token,
			body: { project_id: otherApp.id },
		});
		expect(denied.status).toBe(404);
		const deniedText = await denied.text();
		expect(deniedText.includes(SECRET_VALUE)).toBe(false);
		expect(deniedText.includes(PROVIDER_KEY)).toBe(false);
		expect(deniedText.includes("Pinned Ledger")).toBe(false);
		const after = await db
			.selectFrom("byok_conversation")
			.select("project_id")
			.where("id", "=", conversationId)
			.executeTakeFirst();
		expect(after?.project_id).toBe(app.id);
	});

	test("pinned project is used at inference and conversation delete is member-scoped", async () => {
		const seed = await seedOrg({ orgName: "CLN-206 Pin Inference" });
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const pinned = await seedApp(seed.org.id, { name: "Pinned Ledger" });
		const other = await seedApp(seed.org.id, { name: "Other Ledger" });
		const gatewayId = await createGateway(seed.masterUser.token, "CLN-206 Pin Inference Gateway");
		const conversationId = await openConversation(seed.masterUser.token, gatewayId);
		const path = `/api/ai/agent/conversations/${conversationId}`;
		const saved = await testRequest(path, {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { project_id: pinned.id },
		});
		expect(saved.status).toBe(200);

		installUpstream([`${toolFrame([{ id: "call-list", name: "list_projects", arguments: "{}" }])}data: [DONE]\n\n`]);
		const listed = await testRequest(`${path}/messages`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { body: "List projects" },
		});
		expect(listed.status).toBe(200);
		const listedText = await listed.text();
		assertNoSecret(listedText);
		const listCard = toolPayloads(listedText).find(tool => tool.status === "complete");
		expect((listCard?.projects ?? []).map(project => project.name)).toEqual(["Pinned Ledger"]);
		expect(listedText.includes("Other Ledger")).toBe(false);
		expect(JSON.parse(upstreamBodies[0] ?? "{}").messages[0]).toMatchObject({ role: "system" });
		expect(JSON.stringify(upstreamBodies[0]).includes(pinned.id)).toBe(true);
		expect(other.id).toBeTruthy();

		installUpstream([`${toolFrame([{ id: "call-get", name: "get_project", arguments: "{}" }])}data: [DONE]\n\n`]);
		const got = await testRequest(`${path}/messages`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { body: "Read the pinned project" },
		});
		expect(got.status).toBe(200);
		const gotText = await got.text();
		assertNoSecret(gotText);
		const getCard = toolPayloads(gotText).find(tool => tool.status === "complete");
		expect(getCard?.project?.id).toBe(pinned.id);
		expect(getCard?.project?.name).toBe("Pinned Ledger");

		const member = await seedUser(seed.org.id, seed.roles.manager.id);
		const denied = await testRequest(path, { method: "DELETE", token: member.token });
		expect(denied.status).toBe(404);

		const removed = await testRequest(path, { method: "DELETE", token: seed.masterUser.token });
		expect(removed.status).toBe(204);
		const missing = await testRequest(path, { token: seed.masterUser.token });
		expect(missing.status).toBe(404);
		const db = await getDB();
		const leftover = await db
			.selectFrom("byok_message")
			.select("id")
			.where("conversation_id", "=", conversationId)
			.execute();
		expect(leftover).toHaveLength(0);
	});

	test("stream uses the requested allowed model", async () => {
		const seed = await seedOrg({ orgName: "CLN-206 Model Pick" });
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		setProviderHostResolverForTests(async () => ["93.184.216.34"]);
		const created = await testRequest("/api/ai/gateways", {
			method: "POST",
			token: seed.masterUser.token,
			body: {
				...gatewayBody("CLN-206 Model Gateway"),
				allowed_models: ["gpt-4o-mini", "gpt-4o"],
				prices: [
					{ model: "gpt-4o-mini", input_per_million: 0.15, output_per_million: 0.6 },
					{ model: "gpt-4o", input_per_million: 2.5, output_per_million: 10 },
				],
			},
		});
		expect(created.status).toBe(201);
		const gatewayId = JSON.parse(await created.text()).gateway.id as string;
		const conversationId = await openConversation(seed.masterUser.token, gatewayId);

		installUpstream([`${toolFrame([{ id: "call-list", name: "list_projects", arguments: "{}" }])}data: [DONE]\n\n`]);
		const denied = await testRequest(`/api/ai/agent/conversations/${conversationId}/messages`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { body: "Use a blocked model", model: "gpt-other" },
		});
		expect(denied.status).toBe(403);
		expect(JSON.parse(await denied.text()).code).toBe("model_not_allowed");
		expect(upstreamCalls).toBe(0);

		installUpstream([`data: ${JSON.stringify({
			choices: [{ index: 0, delta: { content: "picked" }, finish_reason: "stop" }],
			usage: { prompt_tokens: 1, completion_tokens: 1 },
		})}\n\ndata: [DONE]\n\n`]);
		const allowed = await testRequest(`/api/ai/agent/conversations/${conversationId}/messages`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { body: "Use gpt-4o", model: "gpt-4o" },
		});
		expect(allowed.status).toBe(200);
		const allowedText = await allowed.text();
		assertNoSecret(allowedText);
		expect(upstreamCalls).toBe(1);
		expect(JSON.parse(upstreamBodies[0] ?? "{}").model).toBe("gpt-4o");
		expect(parseSse(allowedText).some(event => event.event === "token" && event.data.includes("picked"))).toBe(true);
	});
});
