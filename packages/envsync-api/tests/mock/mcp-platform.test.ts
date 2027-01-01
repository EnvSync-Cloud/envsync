import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, test } from "bun:test";

import { callMcpTool, MCP_TOOL_NAMES } from "@/services/mcp/mcp-tool.service";
import { readScopes } from "@/services/mcp/atrium-access-token";
import type { AgentRecord } from "@/services/mcp/agent-client.service";
import { getDB, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";
import { config } from "@/utils/env";

let seed: SeedOrgResult;

function agent(): AgentRecord {
	return {
		id: "agent-test",
		org_id: seed.org.id,
		client_id: "agent-test",
		client_name: "Agent",
		approval_status: "approved",
	};
}

/** Token subject is the seeded master user. No other member is selected. */
function ownedAgent(): AgentRecord {
	return {
		...agent(),
		atrium: {
			sub: seed.masterUser.authServiceId,
			oauthClientId: "owned-oauth-client",
			oauthClientName: "Owned Agent",
		},
	};
}

function payload(body: unknown) {
	const result = body as { content?: Array<{ text?: string }> };
	return JSON.parse(result.content?.[0]?.text ?? "{}") as Record<string, unknown>;
}

/** True when a JSON value is the expected URL as origin + pathname, not a substring. */
function jsonHasExactUrl(body: unknown, expected: string): boolean {
	const target = new URL(expected);
	const visit = (node: unknown): boolean => {
		if (typeof node === "string") {
			try {
				const parsed = new URL(node);
				return parsed.origin === target.origin && parsed.pathname === target.pathname;
			} catch {
				return false;
			}
		}
		if (Array.isArray(node)) return node.some(visit);
		if (node && typeof node === "object") {
			return Object.values(node as Record<string, unknown>).some(visit);
		}
		return false;
	};
	return visit(body);
}

describe.serial("mcp platform tools", () => {
	beforeAll(async () => {
		seed = await seedOrg();
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const db = await getDB();
		const now = new Date();
		const id = randomUUID();
		await db
			.insertInto("mcp_agent_client")
			.values({
				id,
				org_id: seed.org.id,
				client_id: `agent_${id.replaceAll("-", "")}`,
				client_name: "Owned Agent",
				synced_client_name: "Owned Agent",
				secret_hash: randomUUID(),
				approval_status: "approved",
				approved_at: now,
				revoked_at: null,
				created_at: now,
				updated_at: now,
				atrium_client_id: "owned-oauth-client",
			})
			.execute();
	}, 120000);

	test("scopes, schemas, ciphertext, and step-up change requests", async () => {
		const narrow = await callMcpTool(ownedAgent(), "create_project", { name: "Blocked" }, {
			scopes: ["mcp:projects.read"],
			elevatedUntil: null,
		});
		expect(narrow.status).toBe(403);
		expect((narrow.body as { code?: string }).code).toBe("insufficient_scope");

		const created = await callMcpTool(ownedAgent(), "create_project", { name: "Billing", description: "api" }, {
			scopes: ["mcp:projects.write"],
			elevatedUntil: null,
		});
		expect(created.status).toBe(200);
		const project = payload(created.body);
		expect(typeof project.id).toBe("string");

		const env = await callMcpTool(ownedAgent(), "create_environment", {
			app_id: project.id,
			name: "staging",
		}, { scopes: ["mcp:environments.write"], elevatedUntil: null });
		expect(env.status).toBe(200);
		const environment = payload(env.body);
		expect(environment.name).toBe("staging");

		const blockedDelete = await callMcpTool(ownedAgent(), "delete_environment", {
			env_type_id: environment.id,
		}, { scopes: ["mcp:environments.delete"], elevatedUntil: null });
		expect(blockedDelete.status).toBe(403);
		expect((blockedDelete.body as { code?: string }).code).toBe("STEP_UP_REQUIRED");
		expect(String((blockedDelete.body as { authorize_url?: string }).authorize_url)).toContain("prompt=login");

		const secret = "lin_api_secret_value_91";
		const variable = "https://app.example/billing";
		const valuedChange = {
			app_id: project.id,
			env_type_id: environment.id,
			changes: [
				{ kind: "variable", op: "create", key: "APP_URL", value: variable },
				{ kind: "secret", op: "create", key: "LINEAR_API_KEY", value: secret },
				{ kind: "secret", op: "delete", key: "OLD_TOKEN" },
			],
		};
		const blockedValue = await callMcpTool(ownedAgent(), "modify_secret", valuedChange, {
			scopes: ["mcp:changes.write"],
			elevatedUntil: null,
		});
		expect(blockedValue.status).toBe(422);
		expect((blockedValue.body as { code?: string }).code).toBe("MCP_SECRET_VALUE_FORBIDDEN");
		expect((blockedValue.body as { error?: string }).error).toBe(
			"Values cannot be sent through MCP. Add secrets on the project's Secrets page in the dashboard. For variables, run: envsync push",
		);
		expect(JSON.stringify(blockedValue.body).includes(secret)).toBe(false);
		expect(jsonHasExactUrl(blockedValue.body, variable)).toBe(false);

		const blockedChange = await callMcpTool(ownedAgent(), "modify_secret", {
			app_id: project.id,
			env_type_id: environment.id,
			changes: [{ kind: "secret", op: "delete", key: "OLD_TOKEN" }],
		}, { scopes: ["mcp:changes.write"], elevatedUntil: null });
		expect(blockedChange.status).toBe(403);
		expect((blockedChange.body as { code?: string }).code).toBe("STEP_UP_REQUIRED");

		const opened = await callMcpTool(ownedAgent(), "modify_secret", {
			app_id: project.id,
			env_type_id: environment.id,
			changes: [{ kind: "secret", op: "delete", key: "OLD_TOKEN" }],
		}, {
			scopes: ["mcp:changes.write", "step_up"],
			elevatedUntil: new Date(Date.now() + 5 * 60 * 1000),
		});
		expect(opened.status).toBe(200);
		const change = payload(opened.body);
		expect(change.status).toBe("pending");
		expect(change.items).toBe(1);

		const db = await getDB();
		const request = await db.selectFrom("change_request").select(["status"]).where("id", "=", String(change.change_request_id)).executeTakeFirst();
		expect(request?.status).toBe("pending");
		const envItems = await db.selectFrom("change_request_env_item").select("key").where("change_request_id", "=", String(change.change_request_id)).execute();
		const secretItems = await db.selectFrom("change_request_secret_item").select(["key", "proposed_value"]).where("change_request_id", "=", String(change.change_request_id)).execute();
		expect(envItems).toHaveLength(0);
		expect(secretItems.map(row => row.key)).toEqual(["OLD_TOKEN"]);
		expect(JSON.stringify(secretItems).includes(secret)).toBe(false);

		const still = await callMcpTool(ownedAgent(), "get_variable", {
			app_id: project.id,
			env_type_id: environment.id,
			key: "APP_URL",
			plaintext: true,
		}, { scopes: ["mcp:variables.read"], elevatedUntil: null });
		expect(still.status).toBe(404);

		const guide = await callMcpTool(ownedAgent(), "get_agent_guide", { name: "get_secret" }, {
			scopes: ["mcp:guide.read"],
			elevatedUntil: null,
		});
		const page = payload(guide.body);
		expect(page.scope).toBe("mcp:secrets.read");
		expect(JSON.stringify(page.input_schema)).toContain("plaintext");
		expect(JSON.stringify(page.result_schema)).toContain("ciphertext");
		expect(page.example).toBeTruthy();

		const onboarding = await callMcpTool(ownedAgent(), "get_agent_guide", { name: "onboarding" }, {
			scopes: ["mcp:guide.read"],
			elevatedUntil: null,
		});
		expect(onboarding.status).toBe(200);
		const onboardPage = payload(onboarding.body);
		expect(onboardPage.name).toBe("onboarding");
		expect(onboardPage.secrets).toEqual(expect.objectContaining({ code: "MCP_SECRET_VALUE_FORBIDDEN" }));
		expect(onboardPage.providers).toEqual(expect.objectContaining({ skip_default: true, tool: "list_providers" }));
		expect(JSON.stringify(onboardPage).includes("skip_consent")).toBe(true);
		expect(JSON.stringify(onboardPage).includes("envsync sync")).toBe(false);

		const deleted = await callMcpTool(ownedAgent(), "delete_environment", {
			env_type_id: environment.id,
		}, {
			scopes: ["mcp:environments.delete", "step_up"],
			elevatedUntil: new Date(Date.now() + 60_000),
		});
		expect(deleted.status).toBe(200);
		expect(config.ATRIUM_PUBLIC_URL.length).toBeGreaterThan(0);
	});

	test("a variable read returns ciphertext and the pull command", async () => {
		const app = await callMcpTool(ownedAgent(), "create_project", { name: "Reads" });
		const project = payload(app.body);
		const env = await callMcpTool(ownedAgent(), "create_environment", { app_id: project.id, name: "dev" });
		const environment = payload(env.body);
		const plain = "https://reads.example/app";
		const written = await testRequest("/api/env/single", {
			method: "PUT",
			token: seed.masterUser.token,
			body: { key: "APP_URL", value: plain, app_id: project.id, env_type_id: environment.id },
		});
		expect(written.status).toBe(201);

		const read = await callMcpTool(ownedAgent(), "get_variable", {
			app_id: project.id,
			env_type_id: environment.id,
			key: "APP_URL",
			plaintext: true,
		});
		expect(read.status).toBe(200);
		const body = payload(read.body);
		expect(jsonHasExactUrl(body, plain)).toBe(false);
		expect(typeof body.ciphertext).toBe("string");
		const schema = body.schema as { encrypted?: boolean; plaintext_command?: string };
		expect(schema.encrypted).toBe(true);
		expect(schema.plaintext_command).toBe("envsync pull");
	});

	test("a token with no explicit owner is denied and creates no change request", async () => {
		const created = await callMcpTool(agent(), "create_project", { name: "Unowned", description: "none" });
		expect(created.status).toBe(200);
		const project = payload(created.body);
		const env = await callMcpTool(agent(), "create_environment", { app_id: project.id, name: "dev" });
		expect(env.status).toBe(200);
		const environment = payload(env.body);
		const db = await getDB();
		const clientId = randomUUID();
		const now = new Date();
		await db.insertInto("mcp_agent_client").values({
			id: clientId,
			org_id: seed.org.id,
			client_id: `agent_${clientId.replaceAll("-", "")}`,
			client_name: "Unowned",
			secret_hash: "ab".repeat(32),
			approval_status: "approved",
			approved_at: now,
			revoked_at: null,
			atrium_client_id: null,
			synced_client_name: null,
			created_at: now,
			updated_at: now,
		}).execute();
		const unowned: AgentRecord = {
			id: clientId,
			org_id: seed.org.id,
			client_id: `agent_${clientId.replaceAll("-", "")}`,
			client_name: "Unowned",
			approval_status: "approved",
		};
		const before = await db
			.selectFrom("change_request")
			.select("id")
			.where("org_id", "=", seed.org.id)
			.where("app_id", "=", String(project.id))
			.execute();
		expect(before).toHaveLength(0);
		const grant = {
			scopes: ["mcp:changes.write", "step_up"],
			elevatedUntil: new Date(Date.now() + 60_000),
		};
		const changes = {
			app_id: project.id,
			env_type_id: environment.id,
			changes: [{ kind: "variable", op: "delete", key: "APP_URL" }],
		};
		for (const caller of [agent(), unowned]) {
			const denied = await callMcpTool(caller, "modify_secret", changes, grant);
			expect(denied.status).toBe(403);
			expect((denied.body as { code?: string }).code).toBe("MCP_OWNER_REQUIRED");
		}
		const after = await db
			.selectFrom("change_request")
			.select("id")
			.where("org_id", "=", seed.org.id)
			.where("app_id", "=", String(project.id))
			.execute();
		expect(after).toHaveLength(0);
	});

	test("an explicit owner still opens a change request as that member", async () => {
		const older = await seedUser(seed.org.id, seed.roles.developer.id);
		const db = await getDB();
		await db.updateTable("users").set({ created_at: new Date("2020-01-01T00:00:00.000Z") }).where("id", "=", older.id).execute();
		const created = await callMcpTool(ownedAgent(), "create_project", { name: "Owned", description: "member" });
		expect(created.status).toBe(200);
		const project = payload(created.body);
		const env = await callMcpTool(ownedAgent(), "create_environment", { app_id: project.id, name: "dev" });
		expect(env.status).toBe(200);
		const environment = payload(env.body);
		const opened = await callMcpTool(ownedAgent(), "modify_secret", {
			app_id: project.id,
			env_type_id: environment.id,
			changes: [{ kind: "variable", op: "delete", key: "APP_URL" }],
		}, {
			scopes: ["mcp:changes.write", "step_up"],
			elevatedUntil: new Date(Date.now() + 60_000),
		});
		expect(opened.status).toBe(200);
		const change = payload(opened.body);
		expect(change.status).toBe("pending");
		const row = await db
			.selectFrom("change_request")
			.select(["requested_by_user_id", "status"])
			.where("id", "=", String(change.change_request_id))
			.executeTakeFirst();
		expect(row?.status).toBe("pending");
		expect(row?.requested_by_user_id).toBe(seed.masterUser.id);
		expect(row?.requested_by_user_id).not.toBe(older.id);
	});

	test("oidc scopes without mcp are insufficient", async () => {
		const grant = { scopes: ["openid", "profile", "email"], elevatedUntil: null };
		for (const name of MCP_TOOL_NAMES) {
			const denied = await callMcpTool(ownedAgent(), name, {}, grant);
			expect(denied.status).toBe(403);
			expect((denied.body as { code?: string }).code).toBe("insufficient_scope");
		}
	});

	test("non-string scope claim is denied", async () => {
		expect(readScopes({ scope: 42 })).toBeNull();
		expect(readScopes({ scope: ["mcp:projects.read"] })).toBeNull();
		for (const name of ["check_access", "list_projects", "modify_secret"]) {
			const denied = await callMcpTool(ownedAgent(), name, {}, {
				scopes: readScopes({ scope: 42 }),
				elevatedUntil: null,
			});
			expect(denied.status).toBe(403);
			expect((denied.body as { code?: string }).code).toBe("insufficient_scope");
		}
	});

	test("opaque agent with empty scopes still runs approved tools", async () => {
		const grant = { scopes: [], elevatedUntil: null };
		expect(readScopes({})).toEqual([]);
		const checked = await callMcpTool(agent(), "check_access", {}, grant);
		expect(checked.status).toBe(200);
		const projects = await callMcpTool(agent(), "list_projects", {}, grant);
		expect(projects.status).toBe(200);
		const created = await callMcpTool(agent(), "create_project", { name: "Opaque" }, grant);
		expect(created.status).toBe(200);
	});

	test("elevatedUntil without step_up scope is refused", async () => {
		const denied = await callMcpTool(ownedAgent(), "delete_environment", { env_type_id: "env" }, {
			scopes: ["mcp:environments.delete"],
			elevatedUntil: new Date(Date.now() + 60_000),
		});
		expect(denied.status).toBe(403);
		expect((denied.body as { code?: string }).code).toBe("STEP_UP_REQUIRED");
	});

	test("missing atrium sub is 403", async () => {
		const orphan = {
			...agent(),
			atrium: { oauthClientId: "orphan-client", oauthClientName: "Orphan" },
		} as unknown as AgentRecord;
		const opened = await callMcpTool(orphan, "modify_secret", {
			app_id: "app",
			env_type_id: "env",
			changes: [{ kind: "variable", op: "delete", key: "APP_URL" }],
		}, {
			scopes: ["mcp:changes.write", "step_up"],
			elevatedUntil: new Date(Date.now() + 60_000),
		});
		expect(opened.status).toBe(403);
		expect((opened.body as { code?: string }).code).toBe("MCP_OWNER_REQUIRED");

		const app = await callMcpTool(agent(), "create_project", { name: "OrphanRead" });
		const project = payload(app.body);
		const env = await callMcpTool(agent(), "create_environment", { app_id: project.id, name: "dev" });
		const environment = payload(env.body);
		const read = await callMcpTool(orphan, "list_secrets", {
			app_id: project.id,
			env_type_id: environment.id,
		}, { scopes: ["mcp:secrets.read"], elevatedUntil: null });
		expect(read.status).toBe(403);
		expect((read.body as { code?: string }).code).toBe("MCP_OWNER_REQUIRED");
	});

	test("the change-request message omits the client name", async () => {
		const created = await callMcpTool(ownedAgent(), "create_project", { name: "Messaged" });
		const project = payload(created.body);
		const env = await callMcpTool(ownedAgent(), "create_environment", { app_id: project.id, name: "dev" });
		const environment = payload(env.body);
		const opened = await callMcpTool(ownedAgent(), "modify_secret", {
			app_id: project.id,
			env_type_id: environment.id,
			changes: [{ kind: "variable", op: "delete", key: "APP_URL" }],
		}, {
			scopes: ["mcp:changes.write", "step_up"],
			elevatedUntil: new Date(Date.now() + 60_000),
		});
		expect(opened.status).toBe(200);
		const change = payload(opened.body);
		const db = await getDB();
		const row = await db
			.selectFrom("change_request")
			.select("message")
			.where("id", "=", String(change.change_request_id))
			.executeTakeFirst();
		expect(String(row?.message)).not.toContain("Owned Agent");
		expect(String(row?.message)).toContain("Approve it on the dashboard");
	});
});
