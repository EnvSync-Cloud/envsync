import { randomUUID } from "node:crypto";

import { DB } from "@/libs/db";

export async function recordMcpToolAudit(input: {
	orgId: string;
	agentClientId: string | null;
	toolName: string;
	operation: "create" | "update" | "delete";
	appId?: string;
	envTypeId?: string;
	key?: string;
	decision: "step_up_required" | "cli_only";
	metadata?: Record<string, unknown>;
}) {
	const db = await DB.getInstance();
	await db.insertInto("mcp_tool_audit").values({
		id: randomUUID(),
		org_id: input.orgId,
		agent_client_id: input.agentClientId,
		tool_name: input.toolName,
		operation: input.operation,
		target_app_id: input.appId || null,
		target_env_type_id: input.envTypeId || null,
		target_key: input.key || null,
		decision: input.decision,
		metadata: input.metadata ?? {},
		created_at: new Date(),
	}).execute();
}
