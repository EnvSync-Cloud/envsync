import { Hono } from "hono";

import { McpController } from "@/controllers/mcp.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";
import { mcpUnauthorizedChallenge } from "@/services/mcp/oauth-discovery";

const app = new Hono();

app.post("/oauth/register", McpController.register);
app.post("/oauth/token", McpController.token);
app.post("/oauth/execute", McpController.execute);
app.get("/oauth/client", McpController.client);
app.post("/", mcpUnauthorizedChallenge("mcp"), McpController.rpc);

app.use(authMiddleware());

app.get("/agent-access", McpController.listAgentAccess);
app.post("/agent-access/:id/approve", McpController.approveAgent);
app.post("/agent-access/:id/revoke", McpController.revokeAgent);
app.get("/agent-dcr", McpController.getRegistration);
app.patch("/agent-dcr", McpController.setRegistration);
app.post("/change-requests/:id/approve", McpController.approveChange);

export default app;
