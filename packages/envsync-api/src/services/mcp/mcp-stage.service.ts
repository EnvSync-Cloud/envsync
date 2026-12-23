import { randomUUID } from "node:crypto";

import { DB } from "@/libs/db";
import {
	MCP_SECRET_VALUE_FORBIDDEN_CODE,
	MCP_SECRET_VALUE_FORBIDDEN_MESSAGE,
} from "@/services/mcp/mcp-secret-guardrail";

export type StageAuthor =
	| { ok: true; agentClientId: string; metadata?: Record<string, unknown> }
	| { ok: false; status: 400 | 403; error: string; code: string };

export type StageInput = {
	orgId: string;
	agentClientId: string;
	appId: string;
	envTypeId: string;
	key: string;
	value: string;
	metadata?: Record<string, unknown>;
	/** Runs after the target checks and before the insert. Used by Atrium sessions. */
	resolveAuthor?: () => Promise<StageAuthor>;
};

export type StageResult =
	| { ok: true; id: string }
	| { ok: false; status: 400 | 403 | 404 | 422; error: string; code: string };

function cleanKey(value: string) {
	const key = value.trim();
	if (!key || key.length > 128 || /[\u0000-\u001f]/.test(key)) return null;
	return key;
}

/** Inserts a pending change request only. The secret store is untouched here. */
export async function stageMcpChange(input: StageInput): Promise<StageResult> {
	if (input.value.length > 0) {
		return {
			ok: false,
			status: 422,
			error: MCP_SECRET_VALUE_FORBIDDEN_MESSAGE,
			code: MCP_SECRET_VALUE_FORBIDDEN_CODE,
		};
	}
	const key = cleanKey(input.key);
	if (!key) {
		return { ok: false, status: 400, error: "A key is required", code: "MCP_CHANGE_INVALID" };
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

	let agentClientId = input.agentClientId;
	let metadata = input.metadata;
	if (input.resolveAuthor) {
		const author = await input.resolveAuthor();
		if (!author.ok) return author;
		agentClientId = author.agentClientId;
		metadata = author.metadata ?? metadata;
	}

	const id = randomUUID();
	const now = new Date();
	await db
		.insertInto("mcp_change_request")
		.values({
			id,
			org_id: input.orgId,
			agent_client_id: agentClientId,
			app_id: input.appId,
			env_type_id: input.envTypeId,
			key,
			proposed_value: input.value,
			operation: "CREATE",
			status: "pending",
			applied_at: null,
			created_at: now,
			updated_at: now,
			...(metadata ? { metadata } : {}),
		})
		.execute();

	return { ok: true, id };
}
