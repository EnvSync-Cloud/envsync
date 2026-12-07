import { randomUUID } from "node:crypto";

import { DB } from "@/libs/db";

export type StageInput = {
	orgId: string;
	agentClientId: string;
	appId: string;
	envTypeId: string;
	key: string;
	value: string;
};

export type StageResult =
	| { ok: true; id: string }
	| { ok: false; status: 400 | 404; error: string; code: string };

function cleanKey(value: string) {
	const key = value.trim();
	if (!key || key.length > 128 || /[\u0000-\u001f]/.test(key)) return null;
	return key;
}

/** Inserts a pending change request only. The secret store is untouched here. */
export async function stageMcpChange(input: StageInput): Promise<StageResult> {
	const key = cleanKey(input.key);
	if (!key || input.value.length === 0 || input.value.length > 16_384) {
		return { ok: false, status: 400, error: "A key and value are required", code: "MCP_CHANGE_INVALID" };
	}

	const db = await DB.getInstance();
	const app = await db
		.selectFrom("app")
		.select(["id", "org_id"])
		.where("id", "=", input.appId)
		.executeTakeFirst();
	if (!app || app.org_id !== input.orgId) {
		return { ok: false, status: 404, error: "Project was not found", code: "MCP_PROJECT_NOT_FOUND" };
	}
	const envType = await db
		.selectFrom("env_type")
		.select(["id", "org_id", "app_id"])
		.where("id", "=", input.envTypeId)
		.executeTakeFirst();
	if (!envType || envType.org_id !== input.orgId || envType.app_id !== input.appId) {
		return { ok: false, status: 404, error: "Environment was not found", code: "MCP_ENV_NOT_FOUND" };
	}

	const id = randomUUID();
	const now = new Date();
	await db
		.insertInto("mcp_change_request")
		.values({
			id,
			org_id: input.orgId,
			agent_client_id: input.agentClientId,
			app_id: input.appId,
			env_type_id: input.envTypeId,
			key,
			proposed_value: input.value,
			operation: "CREATE",
			status: "pending",
			applied_at: null,
			created_at: now,
			updated_at: now,
		})
		.execute();

	return { ok: true, id };
}
