import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, test } from "bun:test";

import { createMcpApp } from "@/app/mcp";
import { MCP_OAUTH_SCOPES } from "@/services/mcp/mcp-scopes";
import { MCP_TOOL_NAMES } from "@/services/mcp/mcp-tool.service";
import { MCP_PROTOCOL_VERSIONS } from "@/services/mcp/streamable-http";
import { config } from "@/utils/env";

import { getDB, seedApp, seedEnvType, seedOrg, type SeedOrgResult } from "../helpers/db";
import { testRequest } from "../helpers/request";

const MCP_ORIGIN = "https://mcp.envsync.cloud";
/** The only tools whose contract flag is `stepUp: true`. */
const STEP_UP_TOOLS = ["delete_environment", "delete_project", "modify_secret"];
const FALLBACK_PROTOCOL_VERSION = "2025-11-25";
/** A stored secret value the agent guide must never return. */
const SECRET_SENTINEL = "guide-must-not-leak-9f2c41";

type RpcBody = {
	jsonrpc?: string;
	id?: unknown;
	code?: string;
	error?: { code?: number; message?: string };
	result?: {
		protocolVersion?: string;
		serverInfo?: { name?: string; version?: string };
		tools?: Array<{ name?: string; inputSchema?: { type?: string }; scope?: string; stepUp?: boolean }>;
		contents?: Array<{ uri?: string; mimeType?: string; text?: string }>;
	};
};

type RpcResponse = { status: number; json: RpcBody | null; text: string };

type AgentToken = { id: string; token: string };

let app: Awaited<ReturnType<typeof createMcpApp>>;
let seed: SeedOrgResult;
let agentToken: string;

async function rpc(
	path: "/" | "/mcp",
	token: string,
	body: Record<string, unknown>,
	options: { headers?: Record<string, string>; rawBody?: string } = {},
): Promise<RpcResponse> {
	const response = await app.request(`${MCP_ORIGIN}${path}`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			...(token ? { authorization: `Bearer ${token}` } : {}),
			...(options.headers ?? {}),
		},
		body: options.rawBody ?? JSON.stringify(body),
	});
	const text = await response.text();
	let json: RpcBody | null = null;
	if (text) {
		try {
			json = JSON.parse(text) as RpcBody;
		} catch {
			json = null;
		}
	}
	return { status: response.status, json, text };
}

function jsonKeys(value: unknown, found: Set<string> = new Set()): Set<string> {
	if (Array.isArray(value)) {
		for (const item of value) jsonKeys(item, found);
		return found;
	}
	if (value && typeof value === "object") {
		for (const [key, item] of Object.entries(value)) {
			found.add(key);
			jsonKeys(item, found);
		}
	}
	return found;
}

/** Registers an opaque agent client, optionally approving it. */
async function registerAgent(clientName: string, approve: boolean): Promise<AgentToken> {
	const registrar = Buffer.from(
		`${config.ATRIUM_AGENT_DCR_CLIENT_ID}:${config.ATRIUM_AGENT_DCR_CLIENT_SECRET}`,
	).toString("base64");
	const registered = await testRequest("/api/mcp/oauth/register", {
		method: "POST",
		headers: { Authorization: `Basic ${registrar}` },
		body: { client_name: clientName, org_id: seed.org.id },
	});
	expect(registered.status).toBe(201);
	const created = (await registered.json()) as { id: string; client_id: string; client_secret: string };
	const issued = await testRequest("/api/mcp/oauth/token", {
		method: "POST",
		body: {
			grant_type: "client_credentials",
			client_id: created.client_id,
			client_secret: created.client_secret,
		},
	});
	expect(issued.status).toBe(200);
	const token = ((await issued.json()) as { access_token: string }).access_token;
	if (approve) {
		const approved = await testRequest(`/api/mcp/agent-access/${created.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(approved.status).toBe(200);
	}
	return { id: created.id, token };
}

describe.serial("mcp json-rpc contract", () => {
	beforeAll(async () => {
		app = await createMcpApp();
		seed = await seedOrg();
		const project = await seedApp(seed.org.id, { name: "Contract project" });
		const environment = await seedEnvType(seed.org.id, project.id, { name: "staging" });
		const db = await getDB();
		await db
			.insertInto("mcp_secret")
			.values({
				id: randomUUID(),
				org_id: seed.org.id,
				app_id: project.id,
				env_type_id: environment.id,
				key: "LINEAR_API_KEY",
				value: SECRET_SENTINEL,
				created_at: new Date(),
				updated_at: new Date(),
			})
			.execute();

		const enabled = await testRequest("/api/mcp/agent-dcr", {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { enabled: true },
		});
		expect(enabled.status).toBe(200);
		agentToken = (await registerAgent("Contract agent", true)).token;
	}, 120000);

	test("tools list matches the tool contract", async () => {
		for (const path of ["/", "/mcp"] as const) {
			const listed = await rpc(path, agentToken, { jsonrpc: "2.0", id: 1, method: "tools/list" });
			expect(listed.status).toBe(200);
			const tools = listed.json?.result?.tools ?? [];
			const names = tools.map(tool => tool.name ?? "");
			expect(names.length).toBe(MCP_TOOL_NAMES.length);
			expect(new Set(names).size).toBe(names.length);
			expect(names.slice().sort()).toEqual([...MCP_TOOL_NAMES].sort());
			for (const tool of tools) {
				expect(tool.inputSchema?.type).toBe("object");
				expect(tool.stepUp).toBe(STEP_UP_TOOLS.includes(tool.name ?? ""));
				expect(MCP_OAUTH_SCOPES).toContain(tool.scope);
			}
			expect(tools.filter(tool => tool.stepUp === true).map(tool => tool.name).sort()).toEqual(
				STEP_UP_TOOLS,
			);
		}
	});

	test("initialize negotiates the protocol version", async () => {
		for (const version of MCP_PROTOCOL_VERSIONS) {
			const echoed = await rpc("/", agentToken, {
				jsonrpc: "2.0",
				id: 2,
				method: "initialize",
				params: { protocolVersion: version },
			});
			expect(echoed.status).toBe(200);
			expect(echoed.json?.result?.protocolVersion).toBe(version);
			expect(echoed.json?.result?.serverInfo?.name).toBe("envsync-mcp");
		}
		for (const params of [{ protocolVersion: "2001-01-01" }, {}, undefined]) {
			const fallback = await rpc("/", agentToken, {
				jsonrpc: "2.0",
				id: 2,
				method: "initialize",
				params,
			});
			expect(fallback.status).toBe(200);
			expect(fallback.json?.result?.protocolVersion).toBe(FALLBACK_PROTOCOL_VERSION);
			expect(fallback.json?.result?.serverInfo?.name).toBe("envsync-mcp");
		}
	});

	test("guide resource has no secret value", async () => {
		const uri = "envsync://agent-guide/tools/get_secret";
		const read = await rpc("/", agentToken, {
			jsonrpc: "2.0",
			id: 3,
			method: "resources/read",
			params: { uri },
		});
		expect(read.status).toBe(200);
		const contents = read.json?.result?.contents ?? [];
		expect(contents.length).toBe(1);
		expect(contents[0].uri).toBe(uri);
		expect(contents[0].mimeType).toBe("application/json");
		const text = contents[0].text ?? "";
		expect(read.text).not.toContain(SECRET_SENTINEL);
		expect(text).not.toContain(SECRET_SENTINEL);
		expect(text).not.toMatch(/"value"\s*:/);
		const page = JSON.parse(text) as { scope?: string; step_up?: boolean };
		expect(page.scope).toBe("mcp:secrets.read");
		expect(page.step_up).toBe(false);
		expect(jsonKeys(page).has("value")).toBe(false);

		const listed = await rpc("/", agentToken, { jsonrpc: "2.0", id: 3, method: "resources/list" });
		expect(listed.status).toBe(200);
		expect(JSON.stringify(listed.json)).toContain("envsync://agent-guide/onboarding");

		const onboard = await rpc("/", agentToken, {
			jsonrpc: "2.0",
			id: 3,
			method: "resources/read",
			params: { uri: "envsync://agent-guide/onboarding" },
		});
		expect(onboard.status).toBe(200);
		const onboardText = onboard.json?.result?.contents?.[0]?.text ?? "";
		expect(onboardText).toContain("MCP_SECRET_VALUE_FORBIDDEN");
		expect(onboardText).toContain("envsync onboard");
		expect(onboardText).toContain("envsyncrc.toml");
		expect(onboardText).toContain("list_providers");
		expect(onboardText).toContain("default skip");
		expect(onboardText).not.toContain("envsync sync");
		expect(onboardText).not.toMatch(/"value"\s*:/);
		expect(onboardText).not.toMatch(/doppler|infisical|hashicorp|1password|onepassword/i);

		for (const unknownUri of [
			"envsync://agent-guide/tools/get_secret_v2",
			"envsync://agent-guide/secrets/get_secret",
			"envsync://secrets/get_secret",
		]) {
			const unknown = await rpc("/", agentToken, {
				jsonrpc: "2.0",
				id: 4,
				method: "resources/read",
				params: { uri: unknownUri },
			});
			expect(unknown.status).toBe(200);
			expect(unknown.json?.error?.code).toBe(-32601);
		}

		for (const params of [undefined, {}, [], "not-an-object"]) {
			const malformed = await rpc("/", agentToken, {
				jsonrpc: "2.0",
				id: 4,
				method: "resources/read",
				params,
			});
			expect(malformed.status).toBe(200);
			expect(malformed.json?.error?.code).toBe(-32601);
		}
	});

	test("notification ping and unknown method", async () => {
		for (const path of ["/", "/mcp"] as const) {
			const notification = await rpc(path, agentToken, {
				jsonrpc: "2.0",
				method: "notifications/initialized",
			});
			expect(notification.status).toBe(202);
			expect(notification.text).toBe("");

			const pingWithoutId = await rpc(path, agentToken, {
				jsonrpc: "2.0",
				method: "ping",
			});
			expect(pingWithoutId.status).toBe(202);
			expect(pingWithoutId.text).toBe("");
		}

		const ping = await rpc("/", agentToken, { jsonrpc: "2.0", id: 10, method: "ping" });
		expect(ping.status).toBe(200);
		expect(ping.json?.jsonrpc).toBe("2.0");
		expect(ping.json?.id).toBe(10);
		expect(ping.json?.result).toEqual({});

		const unknown = await rpc("/", agentToken, {
			jsonrpc: "2.0",
			id: 11,
			method: "resources/templates/list",
		});
		expect(unknown.status).toBe(200);
		expect(unknown.json?.id).toBe(11);
		expect(unknown.json?.error?.code).toBe(-32601);

		for (const path of ["/", "/mcp"] as const) {
			for (const method of ["GET", "DELETE"] as const) {
				const response = await app.request(`${MCP_ORIGIN}${path}`, {
					method,
					headers: { authorization: `Bearer ${agentToken}` },
				});
				expect(response.status).toBe(405);
				expect(response.headers.get("Allow")).toBe("POST");
			}
		}
	});

	test("bad envelope and bad credentials are refused", async () => {
		const ping = { jsonrpc: "2.0", id: 20, method: "ping" };

		const withApiKey = await rpc("/", agentToken, ping, { headers: { "x-api-key": "static-key" } });
		expect(withApiKey.status).toBe(401);
		expect(withApiKey.json?.code).toBe("AGENT_AUTH_REJECTED");

		const withoutBearer = await rpc("/", "", ping, { headers: { authorization: "" } });
		expect(withoutBearer.status).toBe(401);
		expect(withoutBearer.json?.code).toBe("AGENT_AUTH_REJECTED");

		const basic = await rpc("/", "", ping, { headers: { authorization: "Basic abc" } });
		expect(basic.status).toBe(401);
		expect(basic.json?.code).toBe("AGENT_AUTH_REJECTED");

		const unknownToken = await rpc("/", "opaque-agent-token-not-a-jwt", ping);
		expect(unknownToken.status).toBe(401);
		expect(unknownToken.json?.code).toBe("AGENT_AUTH_REJECTED");

		for (const body of [{ jsonrpc: "2.0" }, { jsonrpc: "2.0", method: 7 }, { id: 1 }, []]) {
			const invalid = await rpc("/", agentToken, body);
			expect(invalid.status).toBe(400);
			expect(invalid.json?.code).toBe("MCP_INVALID");
		}

		const notJson = await rpc("/", agentToken, {}, { rawBody: "{" });
		expect(notJson.status).toBe(400);
		expect(notJson.json?.code).toBe("MCP_INVALID");

		const pending = await registerAgent("Pending contract agent", false);
		const pendingUnknown = await rpc("/", pending.token, {
			jsonrpc: "2.0",
			id: 21,
			method: "resources/templates/list",
		});
		expect(pendingUnknown.status).toBe(403);
		expect(pendingUnknown.json?.code).toBe("AGENT_NOT_APPROVED");
	});

	test("create_secret with a plaintext value is 422", async () => {
		const app = await seedApp(seed.org.id, { name: "Guardrail project" });
		const env = await seedEnvType(seed.org.id, app.id, { name: "dev" });
		const rejected = await rpc("/", agentToken, {
			jsonrpc: "2.0",
			id: 30,
			method: "tools/call",
			params: {
				name: "create_secret",
				arguments: {
					app_id: app.id,
					env_type_id: env.id,
					key: "TOKEN",
					value: SECRET_SENTINEL,
				},
			},
		});
		expect(rejected.status).toBe(422);
		expect(rejected.json?.code).toBe("MCP_SECRET_VALUE_FORBIDDEN");
		expect(rejected.text).toContain("envsync push");
		expect(rejected.text).not.toContain(SECRET_SENTINEL);
	});

	test("list_providers is read-only and rejects tokens", async () => {
		const listed = await rpc("/", agentToken, {
			jsonrpc: "2.0",
			id: 31,
			method: "tools/call",
			params: { name: "list_providers", arguments: {} },
		});
		expect(listed.status).toBe(200);
		expect(listed.text).toContain("skip_default");
		expect(listed.text).toContain("/organisation/integrations");
		expect(listed.text).toContain("github");
		expect(listed.text).not.toMatch(/doppler|infisical|hashicorp|1password|onepassword/i);
		expect(listed.text).not.toMatch(/"token"\s*:/);

		const refused = await rpc("/", agentToken, {
			jsonrpc: "2.0",
			id: 32,
			method: "tools/call",
			params: { name: "list_providers", arguments: { token: SECRET_SENTINEL } },
		});
		expect(refused.status).toBe(422);
		expect(refused.json?.code).toBe("MCP_PROVIDER_CREDENTIAL_FORBIDDEN");
		expect(refused.text).not.toContain(SECRET_SENTINEL);
	});
});
