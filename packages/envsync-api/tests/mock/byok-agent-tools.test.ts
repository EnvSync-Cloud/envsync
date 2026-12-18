import { afterEach, describe, expect, test } from "bun:test";

import { setProviderHostResolverForTests } from "@/helpers/provider-url";
import { AppService } from "@/services/app.service";
import { setByokAgentFetchForTests } from "@/services/byok-agent.service";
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

function toolFrame(calls: Array<{ id: string; name: string; arguments: string }>) {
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

function installUpstream(parts: string[]) {
	upstreamCalls = 0;
	setProviderHostResolverForTests(async () => ["93.184.216.34"]);
	setByokAgentFetchForTests(async (url, init) => {
		upstreamCalls += 1;
		const headers = new Headers(init.headers ?? undefined);
		const raw = typeof init.body === "string" ? init.body : "";
		const authorized = headers.get("authorization") === `Bearer ${PROVIDER_KEY}`;
		const hidden = !raw.includes(PROVIDER_KEY) && !raw.includes(SECRET_VALUE) && url.includes("/chat/completions");
		if (!authorized || !hidden || init.method !== "POST") {
			return new Response("{}", { status: 500, headers: { "content-type": "application/json" } });
		}
		return new Response(sseBody(parts), {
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
		provider: "openai",
		base_url: "https://api.openai.com/v1",
		allowed_models: ["gpt-4o-mini"],
		provider_key: PROVIDER_KEY,
		daily_spend_cap: 25,
		prices: [{ model: "gpt-4o-mini", input_per_million: 0, output_per_million: 0 }],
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

async function createGateway(token: string, name: string) {
	setProviderHostResolverForTests(async () => ["93.184.216.34"]);
	const created = await testRequest("/api/ai/gateways", {
		method: "POST",
		token,
		body: gatewayBody(name),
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
		expect(upstreamCalls).toBe(1);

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
});
