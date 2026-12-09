import { Hono } from "hono";

import { TokenVaultController } from "@/controllers/token_vault.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";
import { cliMiddleware } from "@/middlewares/cli.middleware";
import { mcpUnauthorizedChallenge } from "@/services/mcp/oauth-discovery";
import { mcpTransportMethodNotAllowed } from "@/services/mcp/streamable-http";
import { atriumTokenVaultAlias } from "@/services/mcp/token-vault-alias";

/**
 * Token Vault MCP only. Same handler and middleware as POST /api/token_vault/mcp.
 * Mounted at `/token_vault` and `/token_vault/mcp` on the MCP host.
 * The 401 challenge uses MCP_TOKEN_VAULT_RESOURCE_PATH.
 */
export function createTokenVaultMcpRouter() {
	const app = new Hono();
	app.get("/", () => mcpTransportMethodNotAllowed());
	app.delete("/", () => mcpTransportMethodNotAllowed());
	app.post(
		"/",
		atriumTokenVaultAlias,
		mcpUnauthorizedChallenge("token_vault"),
		authMiddleware(),
		cliMiddleware(),
		TokenVaultController.mcp,
	);
	return app;
}
