import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";

import { AccessTreeController } from "@/controllers/access-tree.controller";
import { AgentVaultController } from "@/controllers/agent_vault.controller";
import { TokenVaultController } from "@/controllers/token_vault.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";
import { cliMiddleware } from "@/middlewares/cli.middleware";
import { flagGuard } from "@/middlewares/flag.middleware";
import { mcpApiAliasesEnabled } from "@/modules/mcp-host";
import {
	accessGroupIntegrationSchema,
	accessGroupOAuthCallbackResponseSchema,
	accessGroupOAuthStartResponseSchema,
	addAccessGroupIntegrationRequestSchema,
	connectorCatalogSchema,
	createAccessGroupRequestSchema,
	deleteAccessGroupQuerySchema,
	oauthCallbackRequestSchema,
	oauthStartQuerySchema,
	updateAccessGroupIntegrationRequestSchema,
	updateAccessGroupRequestSchema,
} from "@/validators/agent_vault.validator";
import {
	accessGroupSchema,
	createTokenVaultAttachmentRequestSchema,
	deleteTokenVaultAccessIntegrationResponseSchema,
	injectTokenVaultAccessRequestSchema,
	injectTokenVaultAccessResponseSchema,
	listTokenVaultAccessQuerySchema,
	listTokenVaultAccessResponseSchema,
	listTokenVaultRequestsResponseSchema,
	resolveTokenVaultAccessEnvResponseSchema,
	setTokenVaultEnabledRequestSchema,
	storeTokenVaultCollectionRequestSchema,
	storeTokenVaultSessionRequestSchema,
	tokenVaultAttachmentSchema,
	tokenVaultFlagsSchema,
	tokenVaultPublicItemSchema,
} from "@/validators/token_vault.validator";
import { mcpUnauthorizedChallenge } from "@/services/mcp/oauth-discovery";
import { mcpTransportMethodNotAllowed } from "@/services/mcp/streamable-http";
import { atriumTokenVaultAlias } from "@/services/mcp/token-vault-alias";

const app = new Hono();

// Before auth so a disabled alias is a missing route, not a 401.
app.use("/mcp", async (ctx, next) => {
	if (!mcpApiAliasesEnabled()) {
		return ctx.notFound();
	}
	await next();
});
app.use("/mcp", async (ctx, next) => {
	if (ctx.req.method === "GET" || ctx.req.method === "DELETE") {
		return mcpTransportMethodNotAllowed();
	}
	await next();
});
app.use("/mcp", atriumTokenVaultAlias);
app.use("/mcp", mcpUnauthorizedChallenge("token_vault"));
// Agent Vault: machine identity credentials on the direct inject API are fully
// handled here (device proof, deny-by-default policy, audit); anything else
// falls through to the user auth chain below.
app.use("/access/:name/inject", AgentVaultController.machineGate("inject"));
app.use("/access/:name/env", AgentVaultController.machineGate("read"));
app.use(authMiddleware());
app.use(cliMiddleware());

app.get(
	"/settings",
	flagGuard("agentic_vault"),
	describeRoute({
		operationId: "getTokenVaultSettings",
		summary: "Get Token Vault settings",
		tags: ["Token Vault"],
		responses: {
			200: {
				description: "Token vault flag and approval policy state",
				content: { "application/json": { schema: resolver(tokenVaultFlagsSchema) } },
			},
		},
	}),
	TokenVaultController.getSettings,
);

app.put(
	"/settings",
	describeRoute({
		operationId: "setTokenVaultEnabled",
		summary: "Update Token Vault settings",
		tags: ["Token Vault"],
		responses: {
			200: {
				description: "Updated token vault flag and approval policy state",
				content: { "application/json": { schema: resolver(tokenVaultFlagsSchema) } },
			},
		},
	}),
	zValidator("json", setTokenVaultEnabledRequestSchema),
	// Enable/loosen requires agentic_vault inside TokenVaultService.updateSettings.
	// Disable/tighten stays available after the flag is revoked.
	TokenVaultController.setEnabled,
);

app.get(
	"/requests",
	describeRoute({
		operationId: "listTokenVaultRequests",
		summary: "List Token Vault requests",
		tags: ["Token Vault"],
		responses: {
			200: {
				description: "Request metadata",
				content: { "application/json": { schema: resolver(listTokenVaultRequestsResponseSchema) } },
			},
		},
	}),
	TokenVaultController.listRequests,
);

app.post(
	"/requests/:reference/authorize",
	describeRoute({
		operationId: "authorizeTokenVaultRequest",
		summary: "Authorize a Token Vault request",
		description:
			"Optional JSON object. Sending value, secret, plaintext, or resolved is rejected with TOKEN_VAULT_VALUE_REJECTED.",
		tags: ["Token Vault"],
		requestBody: {
			required: false,
			content: {
				"application/json": {
					schema: {
						type: "object",
						additionalProperties: true,
						description:
							"Optional. Keys value, secret, plaintext, and resolved are rejected; other fields are ignored.",
					},
				},
			},
		},
		responses: {
			200: {
				description: "Reference metadata",
				content: { "application/json": { schema: resolver(tokenVaultPublicItemSchema) } },
			},
		},
	}),
	TokenVaultController.authorizeRequest,
);

app.post(
	"/attachments",
	describeRoute({
		operationId: "createTokenVaultAttachment",
		summary: "Attach a project scope to Token Vault",
		tags: ["Token Vault"],
		responses: {
			201: {
				description: "Attachment created",
				content: { "application/json": { schema: resolver(tokenVaultAttachmentSchema) } },
			},
		},
	}),
	zValidator("json", createTokenVaultAttachmentRequestSchema),
	TokenVaultController.addAttachment,
);

app.get(
	"/references",
	describeRoute({
		operationId: "listTokenVaultReferences",
		summary: "List Token Vault names and references",
		tags: ["Token Vault"],
		responses: { 200: { description: "References" } },
	}),
	TokenVaultController.listReferences,
);

app.get(
	"/references/:reference",
	describeRoute({
		operationId: "getTokenVaultReference",
		summary: "Read a Token Vault reference",
		tags: ["Token Vault"],
		responses: { 200: { description: "Reference" } },
	}),
	TokenVaultController.readReference,
);

app.post(
	"/collections/:reference",
	describeRoute({
		operationId: "storeTokenVaultCollection",
		summary: "Store a collected token vault item",
		tags: ["Token Vault"],
		responses: {
			200: {
				description: "Reference stored",
				content: { "application/json": { schema: resolver(tokenVaultPublicItemSchema) } },
			},
		},
	}),
	zValidator("json", storeTokenVaultCollectionRequestSchema),
	TokenVaultController.storeCollection,
);

app.post(
	"/sessions",
	describeRoute({
		operationId: "storeTokenVaultSession",
		summary: "Store a session token vault item",
		tags: ["Token Vault"],
		responses: {
			201: {
				description: "Session reference stored",
				content: { "application/json": { schema: resolver(tokenVaultPublicItemSchema) } },
			},
		},
	}),
	zValidator("json", storeTokenVaultSessionRequestSchema),
	TokenVaultController.storeSession,
);

app.get(
	"/connector-catalog",
	describeRoute({
		operationId: "getTokenVaultConnectorCatalog",
		summary: "Pre-built connector registry",
		description: "Same versioned catalog as the dashboard. Never includes secrets.",
		tags: ["Token Vault"],
		responses: {
			200: {
				description: "Connector catalog",
				content: { "application/json": { schema: resolver(connectorCatalogSchema) } },
			},
		},
	}),
	AccessTreeController.catalog,
);
app.get(
	"/access",
	describeRoute({
		operationId: "listTokenVaultAccess",
		summary: "List Token Vault access groups",
		tags: ["Token Vault"],
		responses: {
			200: {
				description: "Access groups",
				content: { "application/json": { schema: resolver(listTokenVaultAccessResponseSchema) } },
			},
		},
	}),
	zValidator("query", listTokenVaultAccessQuerySchema),
	AccessTreeController.list,
);
app.get(
	"/access/:name",
	describeRoute({
		operationId: "getTokenVaultAccess",
		summary: "Get a Token Vault access group",
		tags: ["Token Vault"],
		responses: {
			200: {
				description: "Access group",
				content: { "application/json": { schema: resolver(accessGroupSchema) } },
			},
		},
	}),
	AccessTreeController.get,
);
app.post(
	"/access",
	describeRoute({
		operationId: "createTokenVaultAccess",
		summary: "Create a Token Vault access group",
		tags: ["Token Vault"],
		responses: {
			201: {
				description: "Access group created",
				content: { "application/json": { schema: resolver(accessGroupSchema) } },
			},
		},
	}),
	zValidator("json", createAccessGroupRequestSchema),
	AccessTreeController.create,
);
app.patch(
	"/access/:name",
	describeRoute({
		operationId: "updateTokenVaultAccessGroup",
		summary: "Update an Access Group",
		tags: ["Token Vault"],
		responses: { 200: { description: "Access Group updated" } },
	}),
	zValidator("json", updateAccessGroupRequestSchema),
	AccessTreeController.update,
);
app.delete(
	"/access/:name",
	describeRoute({
		operationId: "deleteTokenVaultAccessGroup",
		summary: "Delete an Access Group",
		tags: ["Token Vault"],
		responses: { 200: { description: "Access Group deleted" } },
	}),
	zValidator("query", deleteAccessGroupQuerySchema),
	AccessTreeController.remove,
);
app.post(
	"/access/:name/integrations",
	describeRoute({
		operationId: "addTokenVaultAccessIntegration",
		summary: "Attach a connector to an Access Group",
		tags: ["Token Vault"],
		responses: {
			201: {
				description: "Connector attached",
				content: { "application/json": { schema: resolver(accessGroupIntegrationSchema) } },
			},
		},
	}),
	zValidator("json", addAccessGroupIntegrationRequestSchema),
	AccessTreeController.addIntegration,
);
app.patch(
	"/access/:name/integrations/:id",
	describeRoute({
		operationId: "updateTokenVaultAccessIntegration",
		summary: "Update a connector on an Access Group",
		tags: ["Token Vault"],
		responses: {
			200: {
				description: "Connector updated",
				content: { "application/json": { schema: resolver(accessGroupIntegrationSchema) } },
			},
		},
	}),
	zValidator("json", updateAccessGroupIntegrationRequestSchema),
	AccessTreeController.updateIntegration,
);
app.delete(
	"/access/:name/integrations/:id",
	describeRoute({
		operationId: "deleteTokenVaultAccessIntegration",
		summary: "Remove a connector from a Token Vault access group",
		tags: ["Token Vault"],
		responses: {
			200: {
				description: "Connector removed",
				content: { "application/json": { schema: resolver(deleteTokenVaultAccessIntegrationResponseSchema) } },
			},
		},
	}),
	AccessTreeController.removeIntegration,
);
app.post(
	"/access/:name/inject",
	describeRoute({
		operationId: "injectTokenVaultAccess",
		summary: "Inject Token Vault access for a host",
		description: "Resolve headers and query for one host on an access group. Requires host.",
		tags: ["Token Vault"],
		responses: {
			200: {
				description: "Injection result",
				content: { "application/json": { schema: resolver(injectTokenVaultAccessResponseSchema) } },
			},
		},
	}),
	zValidator("json", injectTokenVaultAccessRequestSchema),
	AccessTreeController.inject,
);
app.post(
	"/access/:name/env",
	describeRoute({
		operationId: "resolveTokenVaultAccessEnv",
		summary: "Resolve Token Vault access environment",
		description: "Return env vars and MCP connector material for an access group. Body is unused.",
		tags: ["Token Vault"],
		responses: {
			200: {
				description: "Resolved environment",
				content: { "application/json": { schema: resolver(resolveTokenVaultAccessEnvResponseSchema) } },
			},
		},
	}),
	AccessTreeController.env,
);
app.get(
	"/access/:name/oauth/:integration/start",
	describeRoute({
		operationId: "startTokenVaultAccessOAuth",
		summary: "Start connector OAuth",
		description: "Creates a PKCE transaction and returns the provider authorize URL. Never includes tokens or client secrets.",
		tags: ["Token Vault"],
		responses: {
			200: {
				description: "Authorize URL",
				content: { "application/json": { schema: resolver(accessGroupOAuthStartResponseSchema) } },
			},
		},
	}),
	zValidator("query", oauthStartQuerySchema),
	AccessTreeController.oauthStart,
);
app.post(
	"/access/:name/oauth/:integration/callback",
	describeRoute({
		operationId: "completeTokenVaultAccessOAuth",
		summary: "Complete connector OAuth",
		description: "Exchanges the authorization code for tokens and stores them in the vault. The response never includes tokens.",
		tags: ["Token Vault"],
		responses: {
			200: {
				description: "Grant stored",
				content: { "application/json": { schema: resolver(accessGroupOAuthCallbackResponseSchema) } },
			},
		},
	}),
	zValidator("json", oauthCallbackRequestSchema),
	AccessTreeController.oauthCallback,
);

app.post(
	"/mcp",
	describeRoute({
		operationId: "callTokenVaultMcp",
		summary: "Token Vault MCP endpoint",
		description: "JSON-RPC 2.0 tools/call for Token Vault. method is required. Notifications (jsonrpc 2.0 without id) return 202.",
		tags: ["Token Vault"],
		requestBody: {
			required: true,
			content: {
				"application/json": {
					schema: {
						type: "object",
						additionalProperties: true,
						required: ["method"],
						properties: {
							method: { type: "string", description: "JSON-RPC method name" },
							jsonrpc: { type: "string", example: "2.0" },
							id: { description: "JSON-RPC request id. Omit for a notification." },
							params: { type: "object", additionalProperties: true },
						},
					},
				},
			},
		},
		responses: {
			200: { description: "MCP result" },
			202: { description: "JSON-RPC notification accepted" },
		},
	}),
	TokenVaultController.mcp,
);

export default app;
