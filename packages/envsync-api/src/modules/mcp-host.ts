/**
 * MCP root host paths and the API-host alias switch.
 *
 * The MCP process serves one server at `/` and `/mcp`. Token Vault tools are
 * on that server when the access token includes token_vault. `/token_vault`
 * and `/token_vault/mcp` remain legacy aliases. Host selection (mcp.<domain>)
 * is deploy config. This module does not read the Host header.
 *
 * `MCP_API_ALIASES` defaults on. Set it to `false` or `0` to stop serving
 * `/api/mcp` and `/api/token_vault/mcp` on the API process. The root host is
 * unaffected.
 */

export const MCP_ROOT_MOUNT = "/";
export const MCP_PREFIX_MOUNT = "/mcp";
export const TOKEN_VAULT_MCP_MOUNT = "/token_vault";
export const TOKEN_VAULT_MCP_PREFIX_MOUNT = "/token_vault/mcp";

export function mcpApiAliasesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
	const raw = env.MCP_API_ALIASES;
	if (raw === undefined || raw.trim() === "") return true;
	return raw !== "false" && raw !== "0";
}
