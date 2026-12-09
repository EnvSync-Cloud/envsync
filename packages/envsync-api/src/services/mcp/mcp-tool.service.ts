import type { AgentRecord } from "@/services/mcp/agent-client.service";
import { AgentClientService } from "@/services/mcp/agent-client.service";
import { stageMcpChange } from "@/services/mcp/mcp-stage.service";
import {
	getSecretRef,
	listAgentChangeRefs,
	listAuditRefs,
	listChangeRequestRefs,
	listEnvironmentRefs,
	listMemberRefs,
	listProjectRefs,
	listSecretRefs,
} from "@/services/mcp/mcp-read.service";
import { pendingCheckAccessText, publishMcpResult } from "@/services/mcp/redaction";

const stringProp = { type: "string" };

function mcpTool(
	name: string,
	description: string,
	properties: Record<string, { type: string }>,
	required: string[] = [],
) {
	const inputSchema: {
		type: "object";
		properties: Record<string, { type: string }>;
		required?: string[];
	} = { type: "object", properties };
	if (required.length > 0) inputSchema.required = required;
	return { name, description, inputSchema };
}

export const MCP_TOOLS = [
	mcpTool("check_access", "Report whether this agent is approved for the organization.", {}),
	mcpTool("list_projects", "List projects in the organization.", {}),
	mcpTool(
		"list_environments",
		"List environments for a project.",
		{ app_id: stringProp },
		["app_id"],
	),
	mcpTool("list_change_requests", "List change requests. Values are omitted.", {}),
	mcpTool("list_agent_changes", "List agent secret change requests. Proposed values are omitted.", {}),
	mcpTool("list_members", "List members of the organization.", {}),
	mcpTool("list_audit", "List recent audit actions. Details and messages are omitted.", {}),
	mcpTool(
		"list_secrets",
		"List secret names for a project environment.",
		{ app_id: stringProp, env_type_id: stringProp },
		["app_id", "env_type_id"],
	),
	mcpTool(
		"get_secret",
		"Read one secret value.",
		{ app_id: stringProp, env_type_id: stringProp, key: stringProp },
		["app_id", "env_type_id", "key"],
	),
	mcpTool(
		"create_secret",
		"Stage a new secret for approval.",
		{ app_id: stringProp, env_type_id: stringProp, key: stringProp, value: stringProp },
		["app_id", "env_type_id", "key", "value"],
	),
	mcpTool("list_agent_access", "List agent access requests for the organization.", {}),
];

export const MCP_TOOL_NAMES = MCP_TOOLS.map(tool => tool.name);

type ToolResponse = { status: 200 | 400 | 403 | 404; body: unknown };

function textArg(args: Record<string, unknown>, key: string) {
	const value = args[key];
	return typeof value === "string" ? value : "";
}

function atriumSubMetadata(sub: string): Record<string, unknown> | undefined {
	const value = sub.trim();
	if (!value || value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) return undefined;
	return { atrium_sub: value };
}

/** Agent tokens author as themselves. Atrium sessions author as the linked OAuth client. */
async function authorForWrite(agent: AgentRecord): Promise<
	| { ok: true; agentClientId: string; metadata?: Record<string, unknown> }
	| { ok: false; status: 400 | 403; error: string; code: string }
> {
	if (!agent.atrium) return { ok: true, agentClientId: agent.id };
	if (!agent.atrium.oauthClientId) {
		return {
			ok: false,
			status: 400,
			error: "Access token is missing a client_id or azp claim",
			code: "MCP_AUTHOR_CLIENT_REQUIRED",
		};
	}
	const resolved = await AgentClientService.resolveAtriumAuthor({
		orgId: agent.org_id,
		atriumClientId: agent.atrium.oauthClientId,
		clientName: agent.atrium.oauthClientName,
	});
	if (!resolved.ok) return resolved;
	return {
		ok: true,
		agentClientId: resolved.id,
		metadata: atriumSubMetadata(agent.atrium.sub),
	};
}

async function stageSecretWrite(agent: AgentRecord, args: Record<string, unknown>): Promise<ToolResponse> {
	const value = textArg(args, "value");
	const staged = await stageMcpChange({
		orgId: agent.org_id,
		agentClientId: agent.atrium ? "" : agent.id,
		appId: textArg(args, "app_id"),
		envTypeId: textArg(args, "env_type_id"),
		key: textArg(args, "key"),
		value,
		resolveAuthor: agent.atrium ? () => authorForWrite(agent) : undefined,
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

	if (name === "list_environments") {
		const listed = await listEnvironmentRefs(agent.org_id, textArg(args, "app_id"));
		if (!listed) return { status: 404, body: { error: "Project was not found", code: "MCP_PROJECT_NOT_FOUND" } };
		return { status: 200, body: publishMcpResult(listed) };
	}

	if (name === "list_change_requests") {
		return { status: 200, body: publishMcpResult(await listChangeRequestRefs(agent.org_id)) };
	}

	if (name === "list_agent_changes") {
		return { status: 200, body: publishMcpResult(await listAgentChangeRefs(agent.org_id)) };
	}

	if (name === "list_members") {
		return { status: 200, body: publishMcpResult(await listMemberRefs(agent.org_id)) };
	}

	if (name === "list_audit") {
		return { status: 200, body: publishMcpResult(await listAuditRefs(agent.org_id)) };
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

	if (name === "create_secret") return stageSecretWrite(agent, args);

	if (name === "list_agent_access") {
		const items = await AgentClientService.list(agent.org_id);
		return { status: 200, body: publishMcpResult({ queue: "agent_access", items }) };
	}

	return { status: 404, body: { error: "Unknown MCP tool", code: "MCP_TOOL_NOT_FOUND" } };
}
