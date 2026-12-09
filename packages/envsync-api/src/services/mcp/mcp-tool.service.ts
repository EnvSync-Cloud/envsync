import { DB } from "@/libs/db";

import type { AgentRecord } from "@/services/mcp/agent-client.service";
import { AgentClientService } from "@/services/mcp/agent-client.service";
import {
	agentGuideText,
	AGENT_GUIDE_URI,
	isSecretWriteTool,
	MCP_CLI_ONLY_MESSAGE,
	MCP_TOOL_NAMES,
	MCP_TOOLS,
} from "@/services/mcp/agent-guide";
import { recordMcpToolAudit } from "@/services/mcp/mcp-audit.service";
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
import { StepUpService } from "@/services/broker/step-up";

export { MCP_TOOL_NAMES, MCP_TOOLS };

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

function cleanKey(value: string) {
	const key = value.trim();
	if (!key || key.length > 128 || /[\u0000-\u001f]/.test(key)) return null;
	return key;
}

async function refuseSecretWrite(
	agent: AgentRecord,
	name: string,
	args: Record<string, unknown>,
	stepUpToken: string | undefined,
): Promise<ToolResponse> {
	const operation = name === "update_secret" ? "update" : name === "delete_secret" ? "delete" : "create";
	const value = textArg(args, "value");
	const key = cleanKey(textArg(args, "key"));
	if (!key || (operation !== "delete" && (value.length === 0 || value.length > 16_384))) {
		return { status: 400, body: { error: "A key and value are required", code: "MCP_CHANGE_INVALID" } };
	}
	const db = await DB.getInstance();
	const appId = textArg(args, "app_id");
	const envTypeId = textArg(args, "env_type_id");
	const app = await db.selectFrom("app").select(["id", "org_id"]).where("id", "=", appId).executeTakeFirst();
	if (!app || app.org_id !== agent.org_id) {
		return { status: 404, body: { error: "Project was not found", code: "MCP_PROJECT_NOT_FOUND" } };
	}
	const envType = await db
		.selectFrom("env_type")
		.select(["id", "org_id", "app_id"])
		.where("id", "=", envTypeId)
		.executeTakeFirst();
	if (!envType || envType.org_id !== agent.org_id || envType.app_id !== appId) {
		return { status: 404, body: { error: "Environment was not found", code: "MCP_ENV_NOT_FOUND" } };
	}

	let agentClientId = agent.atrium ? "" : agent.id;
	let metadata: Record<string, unknown> | undefined;
	if (agent.atrium) {
		const author = await authorForWrite(agent);
		if (!author.ok) return { status: author.status, body: { error: author.error, code: author.code } };
		agentClientId = author.agentClientId;
		metadata = author.metadata;
	}

	const steppedUp = await StepUpService.verify({
		orgId: agent.org_id,
		subjectKind: "mcp_agent",
		subjectId: agent.id,
		token: stepUpToken,
	});
	await recordMcpToolAudit({
		orgId: agent.org_id,
		agentClientId,
		toolName: name,
		operation,
		appId,
		envTypeId,
		key,
		decision: steppedUp ? "cli_only" : "step_up_required",
		metadata,
	});
	if (!steppedUp) {
		return {
			status: 403,
			body: { error: "Step-up authentication is required", code: "STEP_UP_REQUIRED" },
		};
	}
	return {
		status: 200,
		body: publishMcpResult(
			{
				status: "cli_only",
				code: "MCP_WRITE_CLI_ONLY",
				message: MCP_CLI_ONLY_MESSAGE,
				cli: "envsync push",
				key,
			},
			[value],
		),
	};
}

export async function callMcpTool(
	agent: AgentRecord,
	name: string,
	args: Record<string, unknown>,
	options: { stepUpToken?: string } = {},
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

	if (name === "get_agent_guide") {
		const uri = textArg(args, "uri") || AGENT_GUIDE_URI;
		const text = agentGuideText(uri);
		if (!text) return { status: 404, body: { error: "Guide page was not found", code: "MCP_GUIDE_NOT_FOUND" } };
		return { status: 200, body: publishMcpResult({ content: [{ type: "text", text }] }) };
	}

	if (isSecretWriteTool(name)) return refuseSecretWrite(agent, name, args, options.stepUpToken);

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

	if (name === "list_agent_access") {
		const items = await AgentClientService.list(agent.org_id);
		return { status: 200, body: publishMcpResult({ queue: "agent_access", items }) };
	}

	return { status: 404, body: { error: "Unknown MCP tool", code: "MCP_TOOL_NOT_FOUND" } };
}
