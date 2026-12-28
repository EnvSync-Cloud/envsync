import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, test } from "bun:test";

import { readScopes } from "@/services/mcp/atrium-access-token";
import type { AgentRecord } from "@/services/mcp/agent-client.service";
import { callMcpTool, type McpGrant } from "@/services/mcp/mcp-tool.service";
import { SecretStorePiTService } from "@/services/secret_store_pit.service";
import { getDB, seedApp, seedEnvType, seedOrg, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";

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
			oauthClientId: "scope-stepup-oauth-client",
			oauthClientName: "Scope StepUp Agent",
		},
	};
}

function revokedAgent(): AgentRecord {
	return { ...agent(), id: "agent-revoked", client_id: "agent-revoked", approval_status: "revoked" };
}

function payload(body: unknown) {
	const result = body as { content?: Array<{ text?: string }> };
	return JSON.parse(result.content?.[0]?.text ?? "{}") as Record<string, unknown>;
}

function codeOf(body: unknown) {
	return (body as { code?: string }).code;
}

function futureElevation() {
	return new Date(Date.now() + 5 * 60 * 1000);
}

/** The three step-up tools with their matching scope and an argument set. */
const STEP_UP_TARGETS: Array<[string, Record<string, unknown>, string]> = [
	["delete_project", { app_id: "app" }, "mcp:projects.delete"],
	["delete_environment", { env_type_id: "env" }, "mcp:environments.delete"],
	[
		"modify_secret",
		{
			app_id: "app",
			env_type_id: "env",
			changes: [{ kind: "secret", op: "delete", key: "OLD_TOKEN" }],
		},
		"mcp:changes.write",
	],
];

describe.serial("mcp scope and step-up enforcement", () => {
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
				client_name: "Scope StepUp Agent",
				synced_client_name: "Scope StepUp Agent",
				secret_hash: randomUUID(),
				approval_status: "approved",
				approved_at: now,
				revoked_at: null,
				created_at: now,
				updated_at: now,
				atrium_client_id: "scope-stepup-oauth-client",
			})
			.execute();
	}, 120000);

	test("one mcp scope does not unlock other tools", async () => {
		// A live elevation is present: the scope check still runs first.
		const grant: McpGrant = { scopes: ["mcp:projects.read"], elevatedUntil: futureElevation() };
		const projects = await callMcpTool(ownedAgent(), "list_projects", {}, grant);
		expect(projects.status).toBe(200);

		for (const [name, args] of [
			["create_project", { name: "ScopeBlocked" }],
			["get_secret", { app_id: "app", env_type_id: "env", key: "LINEAR_API_KEY" }],
			["delete_project", { app_id: "app" }],
		] as Array<[string, Record<string, unknown>]>) {
			const denied = await callMcpTool(ownedAgent(), name, args, grant);
			expect(denied.status).toBe(403);
			expect(codeOf(denied.body)).toBe("insufficient_scope");
		}
	});

	test("step-up needs the scope and a future elevatedUntil", async () => {
		const shapes: Array<[string, Date | null]> = [
			["missing", null],
			["in the past", new Date(Date.now() - 60_000)],
			["not a date", "2030-01-01T00:00:00.000Z" as unknown as Date],
		];
		for (const [shape, elevatedUntil] of shapes) {
			for (const [name, args, scope] of STEP_UP_TARGETS) {
				const denied = await callMcpTool(ownedAgent(), name, args, {
					scopes: [scope],
					elevatedUntil,
				});
				const body = denied.body as { code?: string; authorize_url?: string };
				expect([`${name} with ${shape}`, denied.status, body.code]).toEqual([
					`${name} with ${shape}`,
					403,
					"STEP_UP_REQUIRED",
				]);
				const authorizeUrl = new URL(String(body.authorize_url));
				expect(authorizeUrl.pathname).toBe("/oauth/authorize");
				expect(authorizeUrl.searchParams.get("client_id")).toBeTruthy();
				expect(authorizeUrl.searchParams.get("response_type")).toBe("code");
				expect(authorizeUrl.searchParams.get("redirect_uri")).toBeTruthy();
				expect(authorizeUrl.searchParams.get("state") ?? "").toMatch(/^su_/);
				expect(authorizeUrl.searchParams.get("prompt")).toBe("login");
				expect(authorizeUrl.searchParams.get("max_age")).toBe("0");
				expect((authorizeUrl.searchParams.get("scope") ?? "").split(/\s+/)).toContain("step_up");
			}
		}

		// A future elevatedUntil without the step_up scope is still refused.
		for (const [name, args, scope] of STEP_UP_TARGETS) {
			const denied = await callMcpTool(ownedAgent(), name, args, {
				scopes: [scope],
				elevatedUntil: futureElevation(),
			});
			expect(denied.status).toBe(403);
			expect(codeOf(denied.body)).toBe("STEP_UP_REQUIRED");
		}

		// With the scope and a live elevation, modify_secret opens a delete-only
		// change request. A plaintext value is 422 even with step-up.
		const created = await callMcpTool(ownedAgent(), "create_project", { name: "StepUp" }, {
			scopes: ["mcp:projects.write"],
			elevatedUntil: null,
		});
		expect(created.status).toBe(200);
		const project = payload(created.body);
		const env = await callMcpTool(ownedAgent(), "create_environment", { app_id: project.id, name: "dev" }, {
			scopes: ["mcp:environments.write"],
			elevatedUntil: null,
		});
		expect(env.status).toBe(200);
		const environment = payload(env.body);

		const value = "stepup-opened-value-91";
		const forbidden = await callMcpTool(ownedAgent(), "modify_secret", {
			app_id: project.id,
			env_type_id: environment.id,
			changes: [{ kind: "variable", op: "create", key: "APP_URL", value }],
		}, {
			scopes: ["mcp:changes.write", "step_up"],
			elevatedUntil: futureElevation(),
		});
		expect(forbidden.status).toBe(422);
		expect(codeOf(forbidden.body)).toBe("MCP_SECRET_VALUE_FORBIDDEN");
		expect(JSON.stringify(forbidden.body).includes(value)).toBe(false);

		const opened = await callMcpTool(ownedAgent(), "modify_secret", {
			app_id: project.id,
			env_type_id: environment.id,
			changes: [{ kind: "secret", op: "delete", key: "OLD_TOKEN" }],
		}, {
			scopes: ["mcp:changes.write", "step_up"],
			elevatedUntil: futureElevation(),
		});
		expect(opened.status).toBe(200);
		const change = payload(opened.body);
		expect(change.status).toBe("pending");

		const db = await getDB();
		const requests = await db
			.selectFrom("change_request")
			.select(["id", "status"])
			.where("org_id", "=", seed.org.id)
			.where("app_id", "=", String(project.id))
			.execute();
		expect(requests).toHaveLength(1);
		expect(requests[0]?.status).toBe("pending");
		const items = await db
			.selectFrom("change_request_secret_item")
			.select("key")
			.where("change_request_id", "=", String(requests[0]?.id))
			.execute();
		expect(items.map(row => row.key)).toEqual(["OLD_TOKEN"]);

		const still = await callMcpTool(ownedAgent(), "get_variable", {
			app_id: project.id,
			env_type_id: environment.id,
			key: "APP_URL",
			plaintext: true,
		}, { scopes: ["mcp:variables.read"], elevatedUntil: null });
		expect(still.status).toBe(404);
	});

	test("empty opaque scopes still run and a revoked agent does not", async () => {
		const opaque: McpGrant = { scopes: [], elevatedUntil: null };
		expect(readScopes({})).toEqual([]);
		const checked = await callMcpTool(agent(), "check_access", {}, opaque);
		expect(checked.status).toBe(200);
		const projects = await callMcpTool(agent(), "list_projects", {}, opaque);
		expect(projects.status).toBe(200);

		// A non-string scope claim is 403 and is never read as an empty list.
		const unusable = readScopes({ scope: 42 });
		expect(unusable).toBeNull();
		for (const name of ["check_access", "list_projects"]) {
			const denied = await callMcpTool(agent(), name, {}, { scopes: unusable, elevatedUntil: null });
			expect(denied.status).toBe(403);
			expect(codeOf(denied.body)).toBe("insufficient_scope");
		}

		// A revoked agent is refused before any tool runs.
		for (const name of ["check_access", "list_projects", "delete_project"]) {
			const denied = await callMcpTool(revokedAgent(), name, {}, opaque);
			expect(denied.status).toBe(403);
			expect(codeOf(denied.body)).toBe("AGENT_REVOKED");
		}

		const unknown = await callMcpTool(agent(), "no_such_tool", {}, opaque);
		expect(unknown.status).toBe(404);
		expect(codeOf(unknown.body)).toBe("MCP_TOOL_NOT_FOUND");
	});

	test("secret list fallback does not return the stored value", async () => {
		const app = await seedApp(seed.org.id, { name: "Fallback Catalog" });
		const envType = await seedEnvType(seed.org.id, app.id);
		const stored = ["fallback_stored_value_alpha", "fallback_stored_value_beta"];
		await SecretStorePiTService.createSecretStorePiT({
			org_id: seed.org.id,
			app_id: app.id,
			env_type_id: envType.id,
			change_request_message: "seed product vault",
			user_id: seed.masterUser.id,
			envs: stored.map((value, index) => ({
				key: index === 0 ? "DB_PASSWORD" : "API_TOKEN",
				value,
				operation: "CREATE" as const,
			})),
		});

		const listed = await callMcpTool(ownedAgent(), "list_secrets", {
			app_id: app.id,
			env_type_id: envType.id,
		}, { scopes: ["mcp:secrets.read"], elevatedUntil: null });
		expect(listed.status).toBe(200);
		const body = payload(listed.body);
		const secrets = body.secrets as Array<{ reference?: string; stub?: string; key?: string }>;
		expect(secrets.map(entry => entry.key).sort()).toEqual(["API_TOKEN", "DB_PASSWORD"]);
		for (const entry of secrets) {
			expect(entry.stub).toBe("********");
			expect(String(entry.reference).startsWith("secret://")).toBe(true);
		}
		const text = JSON.stringify(listed.body);
		for (const value of stored) expect(text.includes(value)).toBe(false);
	});

	test("scoped write tools run and a platform error is mapped to the response", async () => {
		const created = await callMcpTool(ownedAgent(), "create_project", { name: "Writes" }, {
			scopes: ["mcp:projects.write"],
			elevatedUntil: null,
		});
		expect(created.status).toBe(200);
		const project = payload(created.body);

		const renamed = await callMcpTool(ownedAgent(), "update_project", {
			app_id: project.id,
			name: "Writes Renamed",
			description: "scoped",
		}, { scopes: ["mcp:projects.write"], elevatedUntil: null });
		expect(renamed.status).toBe(200);
		expect(payload(renamed.body).name).toBe("Writes Renamed");

		const env = await callMcpTool(ownedAgent(), "create_environment", { app_id: project.id, name: "dev" }, {
			scopes: ["mcp:environments.write"],
			elevatedUntil: null,
		});
		expect(env.status).toBe(200);
		const environment = payload(env.body);

		const flagged = await callMcpTool(ownedAgent(), "update_environment", {
			env_type_id: environment.id,
			name: "production",
			is_protected: true,
		}, { scopes: ["mcp:environments.write"], elevatedUntil: null });
		expect(flagged.status).toBe(200);
		expect(payload(flagged.body).name).toBe("production");
		expect(payload(flagged.body).is_protected).toBe(true);

		// Platform errors on the write path are mapped, never thrown.
		const missing = await callMcpTool(ownedAgent(), "update_project", {
			app_id: "no-such-project",
			name: "Ghost",
		}, { scopes: ["mcp:projects.write"], elevatedUntil: null });
		expect(missing.status).toBe(404);
		const malformed = await callMcpTool(ownedAgent(), "modify_secret", {
			app_id: project.id,
			env_type_id: environment.id,
			changes: "not-an-array",
		}, { scopes: ["mcp:changes.write", "step_up"], elevatedUntil: futureElevation() });
		expect(malformed.status).toBe(422);
		expect(codeOf(malformed.body)).toBe("MCP_CHANGES_INVALID");

		// The step-up delete runs once the scope and the elevation are both live.
		const deleted = await callMcpTool(ownedAgent(), "delete_project", { app_id: project.id }, {
			scopes: ["mcp:projects.delete", "step_up"],
			elevatedUntil: futureElevation(),
		});
		expect(deleted.status).toBe(200);
		expect(payload(deleted.body).deleted).toBe(true);
	});
});
