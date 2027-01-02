import type { AgentRecord } from "@/services/mcp/agent-client.service";
import { AgentClientService } from "@/services/mcp/agent-client.service";

import {
	createEnvironment,
	createProject,
	deleteEnvironment,
	deleteProject,
	explicitOwner,
	openModifyRequest,
	platformError,
	readProductEntries,
	updateEnvironment,
	updateProject,
} from "@/services/mcp/mcp-platform.service";
import { isKnownScope, stepUpAuthorizeUrl, STEP_UP_SCOPE } from "@/services/mcp/mcp-scopes";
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
import { ONBOARDING_GUIDE, readAgentGuide } from "@/services/mcp/mcp-guide";
import {
	forbiddenProviderCredentialResponse,
	hasForbiddenProviderCredential,
	listProvidersResult,
} from "@/services/mcp/mcp-providers";
import {
	forbiddenPlaintextToolResponse,
	hasForbiddenPlaintextValue,
} from "@/services/mcp/mcp-secret-guardrail";
import { pendingCheckAccessText, publishMcpResult } from "@/services/mcp/redaction";

const stringProp = { type: "string" };
const boolProp = { type: "boolean" };

const valueSchema = {
	type: "object",
	properties: {
		key: stringProp,
		ciphertext: stringProp,
		schema: {
			type: "object",
			properties: {
				type: stringProp,
				sensitive: boolProp,
				encrypted: boolProp,
				plaintext_command: stringProp,
			},
			required: ["type", "sensitive", "encrypted", "plaintext_command"],
		},
	},
	required: ["key", "ciphertext", "schema"],
};

const TOOL_META: Record<string, { scope: string; stepUp?: boolean; example?: unknown; outputSchema?: unknown }> = {
	check_access: { scope: "mcp:access.read", example: {} },
	get_agent_guide: { scope: "mcp:guide.read", example: { name: "onboarding" } },
	list_providers: {
		scope: "mcp:guide.read",
		example: {},
		outputSchema: {
			type: "object",
			properties: {
				skip_default: boolProp,
				setup_url: stringProp,
				credentials: stringProp,
				providers: {
					type: "array",
					items: {
						type: "object",
						properties: { id: stringProp, name: stringProp },
						required: ["id", "name"],
					},
				},
			},
			required: ["skip_default", "setup_url", "credentials", "providers"],
		},
	},
	list_projects: { scope: "mcp:projects.read", example: {} },
	create_project: {
		scope: "mcp:projects.write",
		example: { name: "billing-api" },
		outputSchema: { type: "object", properties: { id: stringProp, name: stringProp }, required: ["id", "name"] },
	},
	update_project: { scope: "mcp:projects.write", example: { app_id: "app", name: "billing" } },
	delete_project: { scope: "mcp:projects.delete", stepUp: true, example: { app_id: "app" } },
	list_environments: { scope: "mcp:environments.read", example: { app_id: "app" } },
	create_environment: { scope: "mcp:environments.write", example: { app_id: "app", name: "staging" } },
	update_environment: { scope: "mcp:environments.write", example: { env_type_id: "env", name: "production" } },
	delete_environment: { scope: "mcp:environments.delete", stepUp: true, example: { env_type_id: "env" } },
	list_secrets: {
		scope: "mcp:secrets.read",
		example: { app_id: "app", env_type_id: "env" },
		outputSchema: { type: "object", properties: { secrets: { type: "array", items: valueSchema } }, required: ["secrets"] },
	},
	get_secret: {
		scope: "mcp:secrets.read",
		example: { app_id: "app", env_type_id: "env", key: "LINEAR_API_KEY" },
		outputSchema: valueSchema,
	},
	list_variables: {
		scope: "mcp:variables.read",
		example: { app_id: "app", env_type_id: "env" },
		outputSchema: { type: "object", properties: { variables: { type: "array", items: valueSchema } }, required: ["variables"] },
	},
	get_variable: {
		scope: "mcp:variables.read",
		example: { app_id: "app", env_type_id: "env", key: "APP_URL", plaintext: true },
		outputSchema: valueSchema,
	},
	modify_secret: {
		scope: "mcp:changes.write",
		stepUp: true,
		example: {
			app_id: "app",
			env_type_id: "env",
			changes: [{ kind: "secret", op: "delete", key: "OLD_TOKEN" }],
		},
		outputSchema: {
			type: "object",
			properties: { change_request_id: stringProp, status: stringProp, items: { type: "integer" } },
			required: ["change_request_id", "status"],
		},
	},
	list_change_requests: { scope: "mcp:changes.read", example: {} },
	list_agent_changes: { scope: "mcp:changes.read", example: {} },
	create_secret: { scope: "mcp:changes.write", example: { app_id: "app", env_type_id: "env", key: "TOKEN" } },
	list_members: { scope: "mcp:members.read", example: {} },
	list_audit: { scope: "mcp:audit.read", example: {} },
	list_agent_access: { scope: "mcp:agents.read", example: {} },
};

export type McpGrant = {
	/**
	 * Public scopes from the token's `scope` claim. An empty list is the
	 * opaque-agent path: the agent's approved tools run without scope checks.
	 * `null` marks a claim that was present but unusable, for example a
	 * non-string `scope`: every tool is denied and the claim is never read as
	 * an empty list.
	 */
	scopes: readonly string[] | null;
	elevatedUntil: Date | null;
};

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
	return decorate({ name, description, inputSchema });
}

function decorate<T extends { name: string }>(tool: T) {
	const meta = TOOL_META[tool.name];
	if (!meta) return tool;
	return {
		...tool,
		scope: meta.scope,
		stepUp: meta.stepUp === true,
		...(meta.outputSchema ? { outputSchema: meta.outputSchema } : {}),
		...(meta.example ? { example: meta.example } : {}),
	};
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
		"get_agent_guide",
		"Read a tool page, or name onboarding for URL-only MCP, envsync onboard, envsyncrc.toml, and the CLI-only secret rule.",
		{ name: stringProp },
		["name"],
	),
	mcpTool(
		"list_providers",
		"List supported sync providers and the dashboard setup URL. Read-only. Skip is the default. Never send provider tokens.",
		{},
	),
	mcpTool("create_project", "Create a project. Also creates a Development environment. Write envsyncrc.toml with app_name and env_type_name. Then the user adds secrets on the dashboard Secrets page; envsync push sets variables.", { name: stringProp, description: stringProp }, ["name"]),
	mcpTool("update_project", "Update a project name or description.", { app_id: stringProp, name: stringProp, description: stringProp }, ["app_id"]),
	mcpTool("delete_project", "Delete a project. Requires step-up.", { app_id: stringProp }, ["app_id"]),
	mcpTool("create_environment", "Create an environment.", { app_id: stringProp, name: stringProp, is_protected: boolProp }, ["app_id", "name"]),
	mcpTool("update_environment", "Update an environment.", { env_type_id: stringProp, name: stringProp, is_protected: boolProp }, ["env_type_id"]),
	mcpTool("delete_environment", "Delete an environment. Requires step-up.", { env_type_id: stringProp }, ["env_type_id"]),
	mcpTool(
		"list_secrets",
		"List secret ciphertext for a project environment. Plaintext is not returned.",
		{ app_id: stringProp, env_type_id: stringProp, plaintext: boolProp },
		["app_id", "env_type_id"],
	),
	mcpTool(
		"get_secret",
		"Read one secret ciphertext. plaintext true still returns ciphertext and the CLI command.",
		{ app_id: stringProp, env_type_id: stringProp, key: stringProp, plaintext: boolProp },
		["app_id", "env_type_id", "key"],
	),
	mcpTool(
		"list_variables",
		"List variable ciphertext for a project environment.",
		{ app_id: stringProp, env_type_id: stringProp, plaintext: boolProp },
		["app_id", "env_type_id"],
	),
	mcpTool(
		"get_variable",
		"Read one variable ciphertext. plaintext true still returns ciphertext and the CLI command.",
		{ app_id: stringProp, env_type_id: stringProp, key: stringProp, plaintext: boolProp },
		["app_id", "env_type_id", "key"],
	),
	mcpTool(
		"modify_secret",
		"Open one dashboard change request. Delete-by-key is allowed. Do not send secret or variable values; that is 422 MCP_SECRET_VALUE_FORBIDDEN. The user adds secret values on the dashboard Secrets page; envsync push sets variables. Requires step-up.",
		{
			app_id: stringProp,
			env_type_id: stringProp,
			changes: { type: "array" },
		},
		["app_id", "env_type_id", "changes"],
	),
	mcpTool(
		"create_secret",
		"Stage a secret KEY for approval. Do not send the value; that is 422 MCP_SECRET_VALUE_FORBIDDEN. The user adds the value on the dashboard Secrets page. Do not use envsync push; it saves a variable.",
		{ app_id: stringProp, env_type_id: stringProp, key: stringProp },
		["app_id", "env_type_id", "key"],
	),
	mcpTool("list_agent_access", "List agent access requests for the organization.", {}),
];

export const MCP_TOOL_NAMES = MCP_TOOLS.map(tool => tool.name);

type ToolResponse = { status: 200 | 400 | 403 | 404 | 409 | 422; body: unknown };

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
		logoUri: agent.atrium.oauthClientLogoUri ?? null,
		clientUri: agent.atrium.oauthClientUri ?? null,
	});
	if (!resolved.ok) return resolved;
	return {
		ok: true,
		agentClientId: resolved.id,
		metadata: atriumSubMetadata(agent.atrium.sub),
	};
}

async function stageSecretWrite(agent: AgentRecord, args: Record<string, unknown>): Promise<ToolResponse> {
	const staged = await stageMcpChange({
		orgId: agent.org_id,
		agentClientId: agent.atrium ? "" : agent.id,
		appId: textArg(args, "app_id"),
		envTypeId: textArg(args, "env_type_id"),
		key: textArg(args, "key"),
		value: "",
		resolveAuthor: agent.atrium ? () => authorForWrite(agent) : undefined,
	});
	if (!staged.ok) return { status: staged.status, body: { error: staged.error, code: staged.code } };
	return {
		status: 200,
		body: publishMcpResult({
			change_request_id: staged.id,
			status: "pending",
			needs_cli_push: true,
			reference: `change-request://${staged.id}`,
		}),
	};
}

function boolArg(args: Record<string, unknown>, key: string) {
	return args[key] === true;
}

function insufficientScope(scope: string): ToolResponse {
	return {
		status: 403,
		body: { error: "insufficient_scope", code: "insufficient_scope", scope },
	};
}

/** A usable grant carries at least one known scope and nothing else. */
function usableScopes(scopes: readonly unknown[] | undefined): scopes is readonly string[] {
	return Boolean(scopes && scopes.length > 0 && scopes.every(entry => isKnownScope(entry)));
}

/**
 * Fail closed when the scope claim is unusable.
 * An empty claim is an opaque agent token, or an Atrium token with no scope
 * claim, and MCP tool scopes are not enforced. A claim that is present but
 * unusable denies every tool and is never treated as an empty list. A
 * non-empty claim must carry the tool's own scope: a list with no `mcp:`
 * scope is denied on every tool.
 */
function scopeDenied(name: string, grant: McpGrant | undefined): ToolResponse | null {
	const required = TOOL_META[name]?.scope ?? "";
	const scopes = grant?.scopes;
	if (scopes === undefined) return null;
	if (scopes === null) return insufficientScope(required);
	if (scopes.length === 0) return null;
	if (!usableScopes(scopes)) return insufficientScope(required);
	if (!isKnownScope(required) || !scopes.includes(required)) return insufficientScope(required);
	return null;
}

/**
 * Deletes and secret modify run only with a live elevation from the token.
 * Step-up needs the `step_up` scope and a future `elevatedUntil` together:
 * a future `elevatedUntil` alone is refused.
 */
function stepUpDenied(name: string, grant: McpGrant | undefined): ToolResponse | null {
	const meta = TOOL_META[name];
	if (!meta?.stepUp) return null;
	const scopes = grant?.scopes;
	const hasStepUp = scopes !== undefined && scopes !== null && scopes.includes(STEP_UP_SCOPE);
	const elevated = grant?.elevatedUntil;
	const live =
		elevated instanceof Date
		&& Number.isFinite(elevated.getTime())
		&& elevated.getTime() > Date.now();
	if (hasStepUp && live) return null;
	return {
		status: 403,
		body: {
			error: "Step-up authentication is required.",
			code: "STEP_UP_REQUIRED",
			authorize_url: stepUpAuthorizeUrl(),
		},
	};
}

export async function callMcpTool(
	agent: AgentRecord,
	name: string,
	args: Record<string, unknown>,
	grant?: McpGrant,
): Promise<ToolResponse> {
	if (agent.approval_status === "revoked") {
		return { status: 403, body: { error: "Agent access was revoked", code: "AGENT_REVOKED" } };
	}

	const denied = scopeDenied(name, grant);
	if (denied) return denied;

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

	if ((name === "create_secret" || name === "modify_secret") && hasForbiddenPlaintextValue(args)) {
		return forbiddenPlaintextToolResponse();
	}

	const stepUp = stepUpDenied(name, grant);
	if (stepUp) return stepUp;

	if (name === "get_agent_guide") {
		const pageName = textArg(args, "name");
		if (pageName === "onboarding" || pageName === "onboard") {
			return { status: 200, body: publishMcpResult(ONBOARDING_GUIDE) };
		}
		const page = readAgentGuide(MCP_TOOLS, `envsync://agent-guide/tools/${pageName}`);
		if (!page) return { status: 404, body: { error: "Tool guide was not found", code: "MCP_GUIDE_NOT_FOUND" } };
		return { status: 200, body: publishMcpResult(page) };
	}

	if (name === "list_providers") {
		if (hasForbiddenProviderCredential(args)) return forbiddenProviderCredentialResponse();
		return { status: 200, body: publishMcpResult(await listProvidersResult()) };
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

	if (name === "create_project" || name === "update_project" || name === "delete_project" || name === "create_environment" || name === "update_environment" || name === "delete_environment" || name === "modify_secret") {
		try {
			if (name === "create_project") {
				return { status: 200, body: publishMcpResult(await createProject(agent.org_id, textArg(args, "name"), textArg(args, "description"))) };
			}
			if (name === "update_project") {
				return { status: 200, body: publishMcpResult(await updateProject(agent.org_id, textArg(args, "app_id"), textArg(args, "name"), textArg(args, "description"))) };
			}
			if (name === "delete_project") {
				return { status: 200, body: publishMcpResult(await deleteProject(agent.org_id, textArg(args, "app_id"))) };
			}
			if (name === "create_environment") {
				return { status: 200, body: publishMcpResult(await createEnvironment(agent.org_id, textArg(args, "app_id"), textArg(args, "name"), boolArg(args, "is_protected"))) };
			}
			if (name === "update_environment") {
				const flag = typeof args.is_protected === "boolean" ? args.is_protected : null;
				return { status: 200, body: publishMcpResult(await updateEnvironment(agent.org_id, textArg(args, "env_type_id"), textArg(args, "name"), flag)) };
			}
			if (name === "delete_environment") {
				return { status: 200, body: publishMcpResult(await deleteEnvironment(agent.org_id, textArg(args, "env_type_id"))) };
			}
			const owner = await explicitOwner(agent);
			if (!owner.ok) return { status: owner.status, body: { error: owner.error, code: owner.code } };
			const authorResult = await authorForWrite(agent);
			if (!authorResult.ok) return { status: authorResult.status, body: { error: authorResult.error, code: authorResult.code } };
			const opened = await openModifyRequest(agent, {
				agentClientId: authorResult.agentClientId,
				clientName: agent.atrium?.oauthClientName || agent.client_name,
				metadata: authorResult.metadata,
			}, textArg(args, "app_id"), textArg(args, "env_type_id"), args.changes);
			return { status: 200, body: publishMcpResult(opened) };
		} catch (error) {
			const mapped = platformError(error);
			if (mapped) return mapped;
			throw error;
		}
	}

	if (name === "list_variables" || name === "get_variable" || name === "list_secrets" || name === "get_secret") {
		const kind = name.includes("variable") ? "variable" : "secret";
		const key = name.startsWith("get_") ? textArg(args, "key") : null;
		try {
			const read = await readProductEntries(kind, agent, textArg(args, "app_id"), textArg(args, "env_type_id"), key, boolArg(args, "plaintext"));
			if ("refused" in read) return { status: 403, body: { error: read.error, code: read.code } };
			if (read.missingProject) return { status: 404, body: { error: "Project was not found", code: "MCP_PROJECT_NOT_FOUND" } };
			if (key && read.entries.length === 0 && kind === "secret") {
				const found = await getSecretRef(agent.org_id, textArg(args, "app_id"), textArg(args, "env_type_id"), key);
				if (!found) return { status: 404, body: { error: "Project was not found", code: "MCP_PROJECT_NOT_FOUND" } };
				if (found.missing) return { status: 404, body: { error: "Secret was not found", code: "MCP_SECRET_NOT_FOUND" } };
				return { status: 200, body: publishMcpResult(found.view, [found.stored]) };
			}
			if (!key && read.entries.length === 0 && kind === "secret") {
				const listed = await listSecretRefs(agent.org_id, textArg(args, "app_id"), textArg(args, "env_type_id"));
				if (!listed) return { status: 404, body: { error: "Project was not found", code: "MCP_PROJECT_NOT_FOUND" } };
				if (listed.view.secrets.length > 0) return { status: 200, body: publishMcpResult(listed.view, listed.stored) };
			}
			if (key && read.entries.length === 0) {
				return { status: 404, body: { error: kind === "secret" ? "Secret was not found" : "Variable was not found", code: kind === "secret" ? "MCP_SECRET_NOT_FOUND" : "MCP_VARIABLE_NOT_FOUND" } };
			}
			const payload = key ? read.entries[0] : kind === "secret" ? { secrets: read.entries } : { variables: read.entries };
			return { status: 200, body: publishMcpResult(payload) };
		} catch (error) {
			const mapped = platformError(error);
			if (mapped) return mapped;
			throw error;
		}
	}

	if (name === "create_secret") return stageSecretWrite(agent, args);

	if (name === "list_agent_access") {
		const items = await AgentClientService.list(agent.org_id);
		return { status: 200, body: publishMcpResult({ queue: "agent_access", items }) };
	}

	return { status: 404, body: { error: "Unknown MCP tool", code: "MCP_TOOL_NOT_FOUND" } };
}
