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
	approveMcpChangeResponseSchema,
	listMcpAgentAccessResponseSchema,
	listMcpChangeRequestsResponseSchema,
	mcpAgentAccessMutationResponseSchema,
	mcpAgentDcrResponseSchema,
	mcpOauthClientResponseSchema,
	mcpOauthExecuteResponseSchema,
	mcpOauthRegisterResponseSchema,
	mcpOauthTokenResponseSchema,
	updateMcpAgentDcrRequestSchema,
} from "@/validators/mcp.validator";

const app = new Hono();

app.get("/", () => mcpTransportMethodNotAllowed());
app.delete("/", () => mcpTransportMethodNotAllowed());
app.post(
	"/oauth/register",
	describeRoute({
		operationId: "registerMcpOauthClient",
		summary: "Register an MCP OAuth client",
		description:
			"RFC 7591 dynamic client registration for MCP agents. Registrar Basic auth. JSON body may include org_id, client_name, and RFC 7591 metadata. Invalid bodies keep MCP DCR error codes.",
		tags: ["MCP"],
		security: [],
		requestBody: {
			required: false,
			content: {
				"application/json": {
					schema: {
						type: "object",
						additionalProperties: true,
						properties: {
							org_id: { type: "string" },
							client_name: { type: "string" },
							redirect_uris: { type: "array", items: { type: "string" } },
							grant_types: { type: "array", items: { type: "string" } },
							response_types: { type: "array", items: { type: "string" } },
							token_endpoint_auth_method: { type: "string" },
						},
					},
				},
			},
		},
		responses: {
			201: {
				description: "Client registered",
				content: { "application/json": { schema: resolver(mcpOauthRegisterResponseSchema) } },
			},
			401: {
				description: "Registrar authentication failed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	McpController.register,
);
app.post(
	"/oauth/token",
	describeRoute({
		operationId: "issueMcpOauthToken",
		summary: "Issue an MCP client-credentials token",
		description:
			"JSON grant_type must be client_credentials with client_id and client_secret. Failures stay AGENT_AUTH_REJECTED.",
		tags: ["MCP"],
		security: [],
		requestBody: {
			required: false,
			content: {
				"application/json": {
					schema: {
						type: "object",
						additionalProperties: true,
						properties: {
							grant_type: { type: "string", example: "client_credentials" },
							client_id: { type: "string" },
							client_secret: { type: "string" },
						},
					},
				},
			},
		},
		responses: {
			200: {
				description: "Access token issued",
				content: { "application/json": { schema: resolver(mcpOauthTokenResponseSchema) } },
			},
			401: {
				description: "MCP client authentication failed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	McpController.token,
);
app.post(
	"/oauth/execute",
	describeRoute({
		operationId: "executeMcpOauthGrant",
		summary: "Execute an Atrium MCP DCR grant",
		description: "Registrar Basic auth. JSON operation must be a granted Atrium DCR operation.",
		tags: ["MCP"],
		security: [],
		requestBody: {
			required: false,
			content: {
				"application/json": {
					schema: {
						type: "object",
						additionalProperties: true,
						properties: {
							operation: { type: "string", example: "dcr:client.create" },
						},
					},
				},
			},
		},
		responses: {
			200: {
				description: "Grant allowed",
				content: { "application/json": { schema: resolver(mcpOauthExecuteResponseSchema) } },
			},
			403: {
				description: "Atrium client is not granted this operation",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	McpController.execute,
);
app.get(
	"/oauth/client",
	describeRoute({
		operationId: "getMcpOauthClient",
		summary: "Read the Atrium MCP DCR registrar client",
		tags: ["MCP"],
		security: [],
		responses: {
			200: {
				description: "Registrar client view",
				content: { "application/json": { schema: resolver(mcpOauthClientResponseSchema) } },
			},
		},
	}),
	McpController.client,
);
app.post(
	"/",
	describeRoute({
		operationId: "callMcpJsonRpc",
		summary: "MCP JSON-RPC",
		description:
			"Streamable HTTP JSON-RPC 2.0. jsonrpc must be \"2.0\" and method is required. Invalid bodies return MCP_INVALID. Notifications return 202.",
		tags: ["MCP"],
		requestBody: {
			required: true,
			content: {
				"application/json": {
					schema: {
						type: "object",
						additionalProperties: true,
						required: ["jsonrpc", "method"],
						properties: {
							jsonrpc: { type: "string", example: "2.0" },
							method: { type: "string" },
							id: { description: "JSON-RPC request id. Omit for a notification." },
							params: { type: "object", additionalProperties: true },
						},
					},
				},
			},
		},
		responses: {
			200: { description: "JSON-RPC result" },
			202: { description: "JSON-RPC notification accepted" },
			400: {
				description: "MCP request is invalid",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			401: {
				description: "MCP client authentication failed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	mcpUnauthorizedChallenge("mcp"),
	McpController.rpc,
);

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
				"application/json": {
					schema: {
						type: "object",
						properties: {
							value: {
								type: "string",
								description: "Proposed secret value. Required when the change has no stored proposal.",
							},
						},
					},
				},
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
