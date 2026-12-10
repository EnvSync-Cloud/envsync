import { beforeAll, describe, expect, test } from "bun:test";

import { callMcpTool } from "@/services/mcp/mcp-tool.service";
import type { AgentRecord } from "@/services/mcp/agent-client.service";
import { getDB, seedOrg, type SeedOrgResult } from "../helpers/db";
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

function payload(body: unknown) {
	const result = body as { content?: Array<{ text?: string }> };
	return JSON.parse(result.content?.[0]?.text ?? "{}") as Record<string, unknown>;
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
	}, 120000);

	test("scopes, schemas, ciphertext, and step-up change requests", async () => {
		const narrow = await callMcpTool(agent(), "create_project", { name: "Blocked" }, {
			scopes: ["mcp:projects.read"],
			elevatedUntil: null,
		});
		expect(narrow.status).toBe(403);
		expect((narrow.body as { code?: string }).code).toBe("insufficient_scope");

		const created = await callMcpTool(agent(), "create_project", { name: "Billing", description: "api" }, {
			scopes: ["mcp:projects.write"],
			elevatedUntil: null,
		});
		expect(created.status).toBe(200);
		const project = payload(created.body);
		expect(typeof project.id).toBe("string");

		const env = await callMcpTool(agent(), "create_environment", {
			app_id: project.id,
			name: "staging",
		}, { scopes: ["mcp:environments.write"], elevatedUntil: null });
		expect(env.status).toBe(200);
		const environment = payload(env.body);
		expect(environment.name).toBe("staging");

		const blockedDelete = await callMcpTool(agent(), "delete_environment", {
			env_type_id: environment.id,
		}, { scopes: ["mcp:environments.delete"], elevatedUntil: null });
		expect(blockedDelete.status).toBe(403);
		expect((blockedDelete.body as { code?: string }).code).toBe("STEP_UP_REQUIRED");
		expect(String((blockedDelete.body as { authorize_url?: string }).authorize_url)).toContain("prompt=login");

		const secret = "lin_api_secret_value_91";
		const variable = "https://app.example/billing";
		const blockedChange = await callMcpTool(agent(), "modify_secret", {
			app_id: project.id,
			env_type_id: environment.id,
			changes: [
				{ kind: "variable", op: "create", key: "APP_URL", value: variable },
				{ kind: "secret", op: "create", key: "LINEAR_API_KEY", value: secret },
				{ kind: "secret", op: "delete", key: "OLD_TOKEN" },
			],
		}, { scopes: ["mcp:changes.write"], elevatedUntil: null });
		expect(blockedChange.status).toBe(403);
		expect((blockedChange.body as { code?: string }).code).toBe("STEP_UP_REQUIRED");

		const opened = await callMcpTool(agent(), "modify_secret", {
			app_id: project.id,
			env_type_id: environment.id,
			changes: [
				{ kind: "variable", op: "create", key: "APP_URL", value: variable },
				{ kind: "secret", op: "create", key: "LINEAR_API_KEY", value: secret },
				{ kind: "secret", op: "delete", key: "OLD_TOKEN" },
			],
		}, {
			scopes: ["mcp:changes.write", "step_up"],
			elevatedUntil: new Date(Date.now() + 5 * 60 * 1000),
		});
		expect(opened.status).toBe(200);
		const change = payload(opened.body);
		expect(change.status).toBe("pending");
		expect(change.items).toBe(3);
		expect(JSON.stringify(opened.body).includes(secret)).toBe(false);
		expect(JSON.stringify(opened.body).includes(variable)).toBe(false);

		const db = await getDB();
		const request = await db.selectFrom("change_request").select(["status"]).where("id", "=", String(change.change_request_id)).executeTakeFirst();
		expect(request?.status).toBe("pending");
		const envItems = await db.selectFrom("change_request_env_item").select("key").where("change_request_id", "=", String(change.change_request_id)).execute();
		const secretItems = await db.selectFrom("change_request_secret_item").select(["key", "proposed_value"]).where("change_request_id", "=", String(change.change_request_id)).execute();
		expect(envItems.map(row => row.key)).toEqual(["APP_URL"]);
		expect(secretItems.map(row => row.key).sort()).toEqual(["LINEAR_API_KEY", "OLD_TOKEN"]);
		expect(JSON.stringify(secretItems).includes(secret)).toBe(false);

		const still = await callMcpTool(agent(), "get_variable", {
			app_id: project.id,
			env_type_id: environment.id,
			key: "APP_URL",
			plaintext: true,
		}, { scopes: ["mcp:variables.read"], elevatedUntil: null });
		expect(still.status).toBe(404);

		const guide = await callMcpTool(agent(), "get_agent_guide", { name: "get_secret" }, {
			scopes: ["mcp:guide.read"],
			elevatedUntil: null,
		});
		const page = payload(guide.body);
		expect(page.scope).toBe("mcp:secrets.read");
		expect(JSON.stringify(page.input_schema)).toContain("plaintext");
		expect(JSON.stringify(page.result_schema)).toContain("ciphertext");
		expect(page.example).toBeTruthy();

		const deleted = await callMcpTool(agent(), "delete_environment", {
			env_type_id: environment.id,
		}, {
			scopes: ["mcp:environments.delete", "step_up"],
			elevatedUntil: new Date(Date.now() + 60_000),
		});
		expect(deleted.status).toBe(200);
		expect(config.ATRIUM_PUBLIC_URL.length).toBeGreaterThan(0);
	});

	test("a variable read returns ciphertext and the pull command", async () => {
		const app = await callMcpTool(agent(), "create_project", { name: "Reads" });
		const project = payload(app.body);
		const env = await callMcpTool(agent(), "create_environment", { app_id: project.id, name: "dev" });
		const environment = payload(env.body);
		const plain = "https://reads.example/app";
		const written = await testRequest("/api/env/single", {
			method: "PUT",
			token: seed.masterUser.token,
			body: { key: "APP_URL", value: plain, app_id: project.id, env_type_id: environment.id },
		});
		expect(written.status).toBe(201);

		const read = await callMcpTool(agent(), "get_variable", {
			app_id: project.id,
			env_type_id: environment.id,
			key: "APP_URL",
			plaintext: true,
		});
		expect(read.status).toBe(200);
		const body = payload(read.body);
		expect(JSON.stringify(body).includes(plain)).toBe(false);
		expect(typeof body.ciphertext).toBe("string");
		const schema = body.schema as { encrypted?: boolean; plaintext_command?: string };
		expect(schema.encrypted).toBe(true);
		expect(schema.plaintext_command).toBe("envsync pull");
	});
});
