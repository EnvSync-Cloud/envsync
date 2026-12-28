import { Hono } from "hono";

import { McpController } from "@/controllers/mcp.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";
import { flagGuard } from "@/middlewares/flag.middleware";
import { mcpUnauthorizedChallenge } from "@/services/mcp/oauth-discovery";
import { mcpTransportMethodNotAllowed } from "@/services/mcp/streamable-http";

const app = new Hono();

app.get("/", () => mcpTransportMethodNotAllowed());
app.delete("/", () => mcpTransportMethodNotAllowed());
app.post("/oauth/register", McpController.register);
app.post("/oauth/token", McpController.token);
app.post("/oauth/execute", McpController.execute);
app.get("/oauth/client", McpController.client);
app.post("/", mcpUnauthorizedChallenge("mcp"), McpController.rpc);

// Scoped so a mount at `/` does not run this middleware on `/health`.
// `/*` already matches the collection URL; a second exact registration would
// claim a DPoP jti twice and fail the request with DPOP_REPLAYED.
for (const path of ["/agent-access/*", "/agent-dcr/*", "/change-requests/*"]) {
	app.use(path, authMiddleware());
	app.use(path, flagGuard("mcp_server"));
}

app.get("/agent-access", McpController.listAgentAccess);
app.post("/agent-access/:id/approve", McpController.approveAgent);
app.post("/agent-access/:id/revoke", McpController.revokeAgent);
app.get("/agent-dcr", McpController.getRegistration);
app.patch("/agent-dcr", McpController.setRegistration);
app.get("/change-requests", McpController.listChanges);
app.post("/change-requests/:id/approve", McpController.approveChange);

export default app;
