import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";

import { McpController } from "@/controllers/mcp.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";
import { flagGuard } from "@/middlewares/flag.middleware";
import { mcpUnauthorizedChallenge } from "@/services/mcp/oauth-discovery";
import { mcpTransportMethodNotAllowed } from "@/services/mcp/streamable-http";
import { errorResponseSchema } from "@/validators/common";
import {
	approveMcpChangeRequestSchema,
	approveMcpChangeResponseSchema,
	listMcpAgentAccessResponseSchema,
	listMcpChangeRequestsResponseSchema,
	mcpAgentAccessMutationResponseSchema,
	mcpAgentDcrResponseSchema,
	updateMcpAgentDcrRequestSchema,
} from "@/validators/mcp.validator";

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

app.get(
	"/agent-access",
	describeRoute({
		operationId: "listMcpAgentAccess",
		summary: "List MCP agent access",
		description: "List pending, approved, and revoked MCP agent clients for the organization.",
		tags: ["MCP"],
		responses: {
			200: {
				description: "Agent access queue",
				content: { "application/json": { schema: resolver(listMcpAgentAccessResponseSchema) } },
			},
			401: {
				description: "Authentication failed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	McpController.listAgentAccess,
);
app.post(
	"/agent-access/:id/approve",
	describeRoute({
		operationId: "approveMcpAgentAccess",
		summary: "Approve MCP agent access",
		description: "Approve a pending MCP agent client. No request body.",
		tags: ["MCP"],
		responses: {
			200: {
				description: "Agent approved",
				content: { "application/json": { schema: resolver(mcpAgentAccessMutationResponseSchema) } },
			},
			401: {
				description: "Authentication failed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			403: {
				description: "Not allowed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	McpController.approveAgent,
);
app.post(
	"/agent-access/:id/revoke",
	describeRoute({
		operationId: "revokeMcpAgentAccess",
		summary: "Revoke MCP agent access",
		description: "Revoke an MCP agent client. No request body.",
		tags: ["MCP"],
		responses: {
			200: {
				description: "Agent revoked",
				content: { "application/json": { schema: resolver(mcpAgentAccessMutationResponseSchema) } },
			},
			401: {
				description: "Authentication failed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			403: {
				description: "Not allowed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	McpController.revokeAgent,
);
app.get(
	"/agent-dcr",
	describeRoute({
		operationId: "getMcpAgentDcr",
		summary: "Get MCP agent DCR registration",
		description: "Read whether dynamic client registration is enabled for this organization.",
		tags: ["MCP"],
		responses: {
			200: {
				description: "DCR registration flag",
				content: { "application/json": { schema: resolver(mcpAgentDcrResponseSchema) } },
			},
			401: {
				description: "Authentication failed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	McpController.getRegistration,
);
app.patch(
	"/agent-dcr",
	describeRoute({
		operationId: "updateMcpAgentDcr",
		summary: "Update MCP agent DCR registration",
		description: "Enable or disable dynamic client registration. Accepts enabled or agent_dcr_registration.",
		tags: ["MCP"],
		responses: {
			200: {
				description: "DCR registration flag",
				content: { "application/json": { schema: resolver(mcpAgentDcrResponseSchema) } },
			},
			400: {
				description: "enabled is required",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			401: {
				description: "Authentication failed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("json", updateMcpAgentDcrRequestSchema),
	McpController.setRegistration,
);
app.get(
	"/change-requests",
	describeRoute({
		operationId: "listMcpChangeRequests",
		summary: "List MCP change requests",
		description: "List agent-authored secret change requests. Proposed values are omitted.",
		tags: ["MCP"],
		responses: {
			200: {
				description: "Change requests",
				content: { "application/json": { schema: resolver(listMcpChangeRequestsResponseSchema) } },
			},
			401: {
				description: "Authentication failed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	McpController.listChanges,
);
app.post(
	"/change-requests/:id/approve",
	describeRoute({
		operationId: "approveMcpChangeRequest",
		summary: "Approve an MCP change request",
		description:
			"Approve an agent secret change. Body is optional; value is required when the change has no stored proposal. Proposed values are never returned.",
		tags: ["MCP"],
		requestBody: {
			required: false,
			content: {
				"application/json": { schema: resolver(approveMcpChangeRequestSchema) },
			},
		},
		responses: {
			200: {
				description: "Change approved",
				content: { "application/json": { schema: resolver(approveMcpChangeResponseSchema) } },
			},
			401: {
				description: "Authentication failed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			403: {
				description: "Only an admin or manager can approve this change",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			422: {
				description: "Secret value required",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	McpController.approveChange,
);

export default app;
