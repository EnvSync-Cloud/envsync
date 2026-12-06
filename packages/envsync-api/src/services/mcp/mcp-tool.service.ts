import type { AgentRecord } from "@/services/mcp/agent-client.service";
import { AgentClientService } from "@/services/mcp/agent-client.service";
import { stageMcpChange } from "@/services/mcp/mcp-stage.service";
import { getSecretRef, listProjectRefs, listSecretRefs } from "@/services/mcp/mcp-read.service";
import { pendingCheckAccessText, publishMcpResult } from "@/services/mcp/redaction";

export const MCP_TOOL_NAMES = [
	"check_access",
	"list_projects",
	"list_secrets",
	"get_secret",
	"create_secret",
	"list_agent_access",
] as const;

type ToolResponse = { status: 200 | 400 | 403 | 404; body: unknown };

function textArg(args: Record<string, unknown>, key: string) {
	const value = args[key];
	return typeof value === "string" ? value : "";
}

export async function callMcpTool(
	agent: AgentRecord,
	name: string,
	args: Record<string, unknown>,
): Promise<ToolResponse> {
	if (agent.approval_status === "revoked") {
		return { status: 403, body: { error: "Agent access was revoked", code: "AGENT_REVOKED" } };
	}

	if (name === "check_access") {
		const text = agent.approval_status === "approved" ? "authentication successful" : pendingCheckAccessText();
		return {
			status: 200,
			body: publishMcpResult({ content: [{ type: "text", text }] }),
		};
	}

	if (agent.approval_status !== "approved") {
		return { status: 403, body: { error: "Approval required", code: "AGENT_NOT_APPROVED" } };
	}

	if (name === "list_projects") {
		return { status: 200, body: publishMcpResult(await listProjectRefs(agent.org_id)) };
	}

	if (name === "list_secrets") {
		const listed = await listSecretRefs(agent.org_id, textArg(args, "app_id"), textArg(args, "env_type_id"));
		if (!listed) return { status: 404, body: { error: "Project was not found", code: "MCP_PROJECT_NOT_FOUND" } };
		return { status: 200, body: publishMcpResult(listed.view, listed.stored) };
	}

	if (name === "get_secret") {
		const found = await getSecretRef(
			agent.org_id,
			textArg(args, "app_id"),
			textArg(args, "env_type_id"),
			textArg(args, "key"),
		);
		if (!found) return { status: 404, body: { error: "Project was not found", code: "MCP_PROJECT_NOT_FOUND" } };
		if (found.missing) return { status: 404, body: { error: "Secret was not found", code: "MCP_SECRET_NOT_FOUND" } };
		return { status: 200, body: publishMcpResult(found.view, [found.stored]) };
	}

	if (name === "create_secret") {
		const value = textArg(args, "value");
		const staged = await stageMcpChange({
			orgId: agent.org_id,
			agentClientId: agent.id,
			appId: textArg(args, "app_id"),
			envTypeId: textArg(args, "env_type_id"),
			key: textArg(args, "key"),
			value,
		});
		if (!staged.ok) return { status: staged.status, body: { error: staged.error, code: staged.code } };
		return {
			status: 200,
			body: publishMcpResult(
				{
					change_request_id: staged.id,
					status: "pending",
					reference: `change-request://${staged.id}`,
				},
				[value],
			),
		};
	}

	if (name === "list_agent_access") {
		const items = await AgentClientService.list(agent.org_id);
		return { status: 200, body: publishMcpResult({ queue: "agent_access", items }) };
	}

	return { status: 404, body: { error: "Unknown MCP tool", code: "MCP_TOOL_NOT_FOUND" } };
}
