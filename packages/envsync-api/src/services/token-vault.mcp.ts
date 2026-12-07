import { ForbiddenError, ValidationError } from "@/libs/errors";

import { TOKEN_VAULT_RESOURCE_TEXT, TOKEN_VAULT_RESOURCE_URI, scrubUnknown, tokenVaultScopeAllowsTools } from "./token-vault.contract";
import { TokenVaultService, type TokenVaultCaller } from "./token-vault.service";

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
			protocolVersion: "2024-11-05",
			serverInfo: { name: "envsync-token-vault", version: "1" },
			capabilities: { resources: {}, tools: {} },
		});
	}

	if (method === "resources/list") {
		return rpcResult(id, {
			resources: [
				{
					uri: TOKEN_VAULT_RESOURCE_URI,
					name: "token-vault-piped-exec",
					mimeType: "text/plain",
					description: "Piped execution format for Token Vault references",
				},
			],
		});
	}

	if (method === "resources/read") {
		const uri = typeof params.uri === "string" ? params.uri : TOKEN_VAULT_RESOURCE_URI;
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

	if (method === "tools/list" || method === "tools/call") {
		if (!tokenVaultScopeAllowsTools({
			scopes: caller.scopes === undefined ? null : caller.scopes,
			consentSelected: caller.consentSelected === true,
		})) {
			if (method === "tools/list") return rpcResult(id, { tools: [] });
			throw new ForbiddenError("Token vault tools require the token_vault scope.", "TOKEN_VAULT_SCOPE_REQUIRED");
		}
	}

	if (method === "tools/list") {
		return rpcResult(id, {
			tools: [
				{ name: "token_vault_list", description: "List token vault names and reference ids." },
				{ name: "token_vault_read", description: "Read a reference or masked stub." },
				{ name: "token_vault_exec", description: "Inject a reference into a child process." },
				{
					name: "token_vault_request_secret",
					description: "Open a collection. Returns a reference only. Optional app_id and env_type_id select the environment.",
				},
			],
		});
	}

	if (method === "tools/call") {
		const name = typeof params.name === "string" ? params.name : "";
		const args = (params.arguments ?? {}) as Record<string, unknown>;
		const payload = await callTool(caller, name, args);
		return rpcResult(id, {
			content: [{ type: "text", text: JSON.stringify(scrubUnknown(payload, [])) }],
			isError: false,
		});
	}

	return rpcResult(id, { isError: true, message: "Unknown token vault method." });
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
