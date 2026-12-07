import { Hono } from "hono";

import { TokenVaultController } from "@/controllers/token_vault.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";
import { cliMiddleware } from "@/middlewares/cli.middleware";

/**
 * Token Vault MCP only. Same handler and middleware as POST /api/token_vault/mcp.
 * Mounted at `/token_vault` and `/token_vault/mcp` on the MCP host.
 */
export function createTokenVaultMcpRouter() {
	const app = new Hono();
	app.post("/", authMiddleware(), cliMiddleware(), TokenVaultController.mcp);
	return app;
}
