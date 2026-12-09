import { DB } from "@/libs/db";
import { ForbiddenError, ValidationError } from "@/libs/errors";

import {
	TOKEN_VAULT_OAUTH_SCOPE,
	TOKEN_VAULT_RESOURCE_TEXT,
	TOKEN_VAULT_RESOURCE_URI,
	TOKEN_VAULT_SCOPE_DENIED_MESSAGE,
	tokenVaultScopeAllowsTools,
} from "./token-vault.contract";
import { negotiateMcpProtocolVersion } from "./mcp/streamable-http";
import { agentGuideText, guideResources } from "./mcp/agent-guide";
import { recordMcpToolAudit } from "./mcp/mcp-audit.service";
import { publishMcpResult } from "./mcp/redaction";
import { TokenVaultService, type TokenVaultCaller } from "./token-vault.service";

const stringProp = { type: "string" };

export const TOKEN_VAULT_TOOLS: Array<{
	name: string;
	description: string;
	inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
}> = [
	{
		name: "token_vault_list",
		description: "List token vault names and reference ids.",
		inputSchema: {
			type: "object",
			properties: { app_id: stringProp, env_type_id: stringProp, session_id: stringProp },
		},
	},
	{
		name: "token_vault_read",
		description: "Read a reference or masked stub.",
		inputSchema: { type: "object", properties: { reference: stringProp }, required: ["reference"] },
	},
	{
		name: "token_vault_exec",
		description: "Inject a reference into a child process.",
		inputSchema: {
			type: "object",
			properties: {
				reference: stringProp,
				command: { type: "array", items: stringProp },
				env_name: stringProp,
				stdin: { type: "boolean" },
			},
			required: ["reference", "command", "env_name"],
		},
	},
	{
		name: "token_vault_request_secret",
		description:
			"Open a collection. Returns a reference only. Optional app_id and env_type_id select the environment.",
		inputSchema: {
			type: "object",
			properties: {
				name: stringProp,
				session_id: stringProp,
				app_id: stringProp,
				env_type_id: stringProp,
				value: {},
			},
			required: ["name", "session_id"],
		},
	},
];

export const TOKEN_VAULT_TOOL_NAMES = TOKEN_VAULT_TOOLS.map(tool => tool.name);

export function isTokenVaultToolName(name: string): boolean {
	return TOKEN_VAULT_TOOL_NAMES.includes(name);
}

/**
 * Member behind an Atrium MCP access token.
 * Opaque agent tokens are not passed here. They have no scope claim.
 */
export async function tokenVaultCallerForAtriumMember(input: {
	orgId: string;
	directoryUserId: string;
	clientId: string | null;
	scopes: string[];
}): Promise<TokenVaultCaller | null> {
	const directoryUserId = input.directoryUserId.trim();
	if (!directoryUserId || !input.scopes.includes(TOKEN_VAULT_OAUTH_SCOPE)) return null;
	const db = await DB.getInstance();
	const user = await db
		.selectFrom("users")
		.select(["id"])
		.where("org_id", "=", input.orgId)
		.where("auth_service_id", "=", directoryUserId)
		.where("is_active", "=", true)
		.executeTakeFirst();
	if (!user) return null;
	return {
		userId: user.id,
		orgId: input.orgId,
		authType: "oidc",
		directoryUserId,
		clientId: input.clientId ?? undefined,
		scopes: input.scopes,
		consentSelected: true,
	};
}

function rpcId(value: unknown): string | number | null {
	if (typeof value === "string" || typeof value === "number" || value === null) return value;
	return null;
}

function rpcResult(id: string | number | null, result: unknown) {
	return { jsonrpc: "2.0", id, result };
}

export async function handleTokenVaultMcp(caller: TokenVaultCaller, body: Record<string, unknown>) {
	const id = rpcId(body.id);
	const method = typeof body.method === "string" ? body.method : "";
	const params =
		body.params && typeof body.params === "object" && !Array.isArray(body.params)
			? (body.params as Record<string, unknown>)
			: {};

	if (method === "initialize") {
		return rpcResult(id, {
			protocolVersion: negotiateMcpProtocolVersion(
				params && typeof params.protocolVersion === "string" ? params.protocolVersion : undefined,
			),
			serverInfo: { name: "envsync-token-vault", version: "1" },
			capabilities: { resources: {}, prompts: {}, tools: {} },
		});
	}

	if (method === "ping") return rpcResult(id, {});

	if (method === "prompts/list") return rpcResult(id, { prompts: [] });

	if (method === "resources/list") {
		return rpcResult(id, {
			resources: [
				{
					uri: TOKEN_VAULT_RESOURCE_URI,
					name: "token-vault-piped-exec",
					mimeType: "text/plain",
					description: "Piped execution format for Token Vault references",
				},
				...guideResources().filter(resource => resource.uri.includes("token_vault") || resource.name === "agent-guide"),
			],
		});
	}

	if (method === "resources/read") {
		const uri = typeof params.uri === "string" ? params.uri : TOKEN_VAULT_RESOURCE_URI;
		const guide = agentGuideText(uri);
		if (guide && uri !== TOKEN_VAULT_RESOURCE_URI) {
			return rpcResult(id, {
				contents: [{ uri, mimeType: "text/markdown", text: guide }],
			});
		}
		if (uri !== TOKEN_VAULT_RESOURCE_URI) {
			return rpcResult(id, { contents: [], isError: true, message: "Unknown token vault resource." });
		}
		return rpcResult(id, {
			contents: [
				{
					uri: TOKEN_VAULT_RESOURCE_URI,
					mimeType: "text/plain",
					text: TOKEN_VAULT_RESOURCE_TEXT,
				},
			],
		});
	}

	// Session tokens on the legacy alias. A missing scope claim still reaches the tools.
	// An Atrium access token is handled before this predicate and needs token_vault.
	// A consent token that left token_vault unticked does not. The main MCP server
	// requires the scope on the verified access token and does not call this predicate.
	if (method === "tools/list" || method === "tools/call") {
		if (!tokenVaultScopeAllowsTools({
			scopes: caller.scopes === undefined ? null : caller.scopes,
			consentSelected: caller.consentSelected === true,
		})) {
			if (method === "tools/list") return rpcResult(id, { tools: [] });
			throw new ForbiddenError(TOKEN_VAULT_SCOPE_DENIED_MESSAGE, "TOKEN_VAULT_SCOPE_REQUIRED");
		}
	}

	if (method === "tools/list") {
		return rpcResult(id, { tools: TOKEN_VAULT_TOOLS });
	}

	if (method === "tools/call") {
		const name = typeof params.name === "string" ? params.name : "";
		const args = (params.arguments ?? {}) as Record<string, unknown>;
		const payload = await callTool(caller, name, args);
		return rpcResult(id, publishMcpResult(payload));
	}

	return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } };
}

async function callTool(
	caller: TokenVaultCaller,
	name: string,
	args: Record<string, unknown>,
): Promise<unknown> {
	if (name === "token_vault_list") {
		const items = await TokenVaultService.listReferences(caller, {
			app_id: typeof args.app_id === "string" ? args.app_id : undefined,
			env_type_id: typeof args.env_type_id === "string" ? args.env_type_id : undefined,
			session_id: typeof args.session_id === "string" ? args.session_id : undefined,
		});
		return { items };
	}
	if (name === "token_vault_read") {
		const reference = typeof args.reference === "string" ? args.reference : "";
		return TokenVaultService.readReference(caller, reference);
	}
	if (name === "token_vault_request_secret") {
		if ("value" in args && args.value !== undefined && args.value !== null) {
			await recordMcpToolAudit({
				orgId: caller.orgId,
				agentClientId: caller.clientId ?? caller.userId,
				toolName: name,
				operation: "create",
				appId: typeof args.app_id === "string" ? args.app_id : undefined,
				envTypeId: typeof args.env_type_id === "string" ? args.env_type_id : undefined,
				key: typeof args.name === "string" ? args.name : undefined,
				decision: "cli_only",
			});
		}
		return TokenVaultService.requestSecret(caller, {
			name: typeof args.name === "string" ? args.name : "",
			session_id: typeof args.session_id === "string" ? args.session_id : "",
			app_id: typeof args.app_id === "string" ? args.app_id : undefined,
			env_type_id: typeof args.env_type_id === "string" ? args.env_type_id : undefined,
			value: "value" in args ? args.value : undefined,
		});
	}
	if (name === "token_vault_exec") {
		const command = Array.isArray(args.command) ? args.command.filter((part): part is string => typeof part === "string") : [];
		return TokenVaultService.execReference(caller, {
			reference: typeof args.reference === "string" ? args.reference : "",
			command,
			env_name: typeof args.env_name === "string" ? args.env_name : "",
			stdin: args.stdin === true,
		});
	}
	throw new ValidationError("Unknown token vault tool.", "TOKEN_VAULT_UNKNOWN_TOOL");
}
