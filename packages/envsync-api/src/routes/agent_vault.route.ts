import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";

import { AgentVaultController } from "@/controllers/agent_vault.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";
import { cliMiddleware } from "@/middlewares/cli.middleware";
import { flagGuard } from "@/middlewares/flag.middleware";
import {
	accessGroupIntegrationSchema,
	accessGroupOAuthCallbackResponseSchema,
	accessGroupOAuthStartResponseSchema,
	addAccessGroupIntegrationRequestSchema,
	beginMachineVaultStepUpRequestSchema,
	beginMachineVaultStepUpResponseSchema,
	completeCliMachineVaultStepUpRequestSchema,
	connectorCatalogSchema,
	createAccessGroupRequestSchema,
	createMachineIdentityRequestSchema,
	deleteAccessGroupQuerySchema,
	exchangeMachineVaultStepUpRequestSchema,
	machineAuditQuerySchema,
	machineIdentityPolicyRequestSchema,
	machineVaultStepUpCompleteResponseSchema,
	oauthCallbackRequestSchema,
	oauthStartQuerySchema,
	openBrokerSessionRequestSchema,
	updateAccessGroupIntegrationRequestSchema,
	updateAccessGroupRequestSchema,
} from "@/validators/agent_vault.validator";

const app = new Hono();

app.use(authMiddleware());
app.use(cliMiddleware());
app.use(flagGuard("agentic_vault"));

app.post(
	"/broker-sessions",
	describeRoute({
		operationId: "openBrokerAgentSession",
		summary: "Open a 15-minute broker agent",
		description:
			"Binds the CLI DPoP key to one access tree for 15 minutes. No bearer secret is returned. Auth login does not call this.",
		tags: ["Agent Vault"],
		responses: {
			200: { description: "Agent id, name, and expiry" },
			401: { description: "Pending or missing device" },
			403: {
				description:
					"STEP_UP_REQUIRED with a CLI device-code challenge (authorize URL, device code, and token endpoint), or the caller is not the CLI",
			},
		},
	}),
	zValidator("json", openBrokerSessionRequestSchema),
	AgentVaultController.openBrokerSession,
);

app.post(
	"/identities",
	describeRoute({
		operationId: "createMachineIdentity",
		summary: "Create a machine identity",
		description:
			"Create a short-lived, device-bound machine identity for an agent or CI job. Requires step-up verification. The token is returned once and never again.",
		tags: ["Agent Vault"],
		responses: {
			201: { description: "Identity created; token returned exactly once" },
			403: { description: "STEP_UP_REQUIRED with the step-up authorize_url, or role denied" },
		},
	}),
	zValidator("json", createMachineIdentityRequestSchema),
	AgentVaultController.createIdentity,
);

app.get(
	"/identities",
	describeRoute({
		operationId: "listMachineIdentities",
		summary: "List machine identities",
		description: "Never returns token fields.",
		tags: ["Agent Vault"],
		responses: { 200: { description: "Machine identities" } },
	}),
	AgentVaultController.listIdentities,
);

app.get(
	"/identities/:id",
	describeRoute({
		operationId: "getMachineIdentity",
		summary: "Get a machine identity",
		description: "Never returns token fields.",
		tags: ["Agent Vault"],
		responses: { 200: { description: "Machine identity" } },
	}),
	AgentVaultController.getIdentity,
);

app.post(
	"/identities/:id/rotate",
	describeRoute({
		operationId: "rotateMachineIdentityToken",
		summary: "Rotate a machine identity token",
		description: "Requires step-up verification. The new token is returned once.",
		tags: ["Agent Vault"],
		responses: {
			200: { description: "New token issued" },
			403: { description: "STEP_UP_REQUIRED with the step-up authorize_url" },
		},
	}),
	AgentVaultController.rotateIdentity,
);

app.post(
	"/identities/:id/revoke",
	describeRoute({
		operationId: "revokeMachineIdentity",
		summary: "Revoke a machine identity",
		description: "Requires step-up verification. The token fails on its next use.",
		tags: ["Agent Vault"],
		responses: {
			200: { description: "Identity revoked" },
			403: { description: "STEP_UP_REQUIRED with the step-up authorize_url" },
		},
	}),
	AgentVaultController.revokeIdentity,
);

app.get(
	"/identities/:id/policies",
	describeRoute({
		operationId: "listMachineIdentityPolicies",
		summary: "List access policies for a machine identity",
		tags: ["Agent Vault"],
		responses: { 200: { description: "Policies" } },
	}),
	AgentVaultController.listPolicies,
);

app.put(
	"/identities/:id/policies",
	describeRoute({
		operationId: "upsertMachineIdentityPolicy",
		summary: "Create or update an access policy",
		description:
			"Deny by default: only listed project/environment/path/action tuples are allowed. Requires step-up verification.",
		tags: ["Agent Vault"],
		responses: {
			201: { description: "Policy stored" },
			403: { description: "STEP_UP_REQUIRED with the step-up authorize_url" },
		},
	}),
	zValidator("json", machineIdentityPolicyRequestSchema),
	AgentVaultController.upsertPolicy,
);

app.delete(
	"/identities/:id/policies/:policyId",
	describeRoute({
		operationId: "deleteMachineIdentityPolicy",
		summary: "Remove an access policy",
		description: "Requires step-up verification.",
		tags: ["Agent Vault"],
		responses: {
			200: { description: "Policy removed" },
			403: { description: "STEP_UP_REQUIRED with the step-up authorize_url" },
		},
	}),
	AgentVaultController.removePolicy,
);

app.get(
	"/audit",
	describeRoute({
		operationId: "listMachineIdentityAudit",
		summary: "Agent Vault audit log",
		description: "Every inject, read, denial, identity and policy change, with decision and reason. No secret values.",
		tags: ["Agent Vault"],
		responses: { 200: { description: "Audit entries" } },
	}),
	zValidator("query", machineAuditQuerySchema),
	AgentVaultController.listAudit,
);

app.get(
	"/connector-catalog",
	describeRoute({
		operationId: "getMachineVaultConnectorCatalog",
		summary: "Pre-built connector registry",
		description: "Versioned catalog of API and MCP connector presets. Never includes secrets.",
		tags: ["Agent Access"],
		responses: {
			200: {
				description: "Connector catalog",
				content: { "application/json": { schema: resolver(connectorCatalogSchema) } },
			},
		},
	}),
	AgentVaultController.getConnectorCatalog,
);

app.get(
	"/access-groups",
	describeRoute({
		operationId: "listAccessGroups",
		summary: "List Access Groups",
		description: "Dashboard alias for access trees. Does not require the token_vault scope.",
		tags: ["Agent Access"],
		responses: { 200: { description: "Access Groups" } },
	}),
	AgentVaultController.listAccessGroups,
);

app.post(
	"/access-groups",
	describeRoute({
		operationId: "createAccessGroup",
		summary: "Create an Access Group",
		tags: ["Agent Access"],
		responses: {
			201: { description: "Access Group created" },
			403: { description: "Manager role required, or STEP_UP_REQUIRED" },
		},
	}),
	zValidator("json", createAccessGroupRequestSchema),
	AgentVaultController.createAccessGroup,
);

app.get(
	"/access-groups/:name",
	describeRoute({
		operationId: "getAccessGroup",
		summary: "Get an Access Group",
		tags: ["Agent Access"],
		responses: { 200: { description: "Access Group" } },
	}),
	AgentVaultController.getAccessGroup,
);

app.patch(
	"/access-groups/:name",
	describeRoute({
		operationId: "updateAccessGroup",
		summary: "Update an Access Group stamp or step-up flag",
		description: "Group name is immutable. Patch app_id, env_type_id, and step_up_required only.",
		tags: ["Agent Access"],
		responses: {
			200: { description: "Access Group updated" },
			403: { description: "Manager role required, or STEP_UP_REQUIRED" },
		},
	}),
	zValidator("json", updateAccessGroupRequestSchema),
	AgentVaultController.updateAccessGroup,
);

app.delete(
	"/access-groups/:name",
	describeRoute({
		operationId: "deleteAccessGroup",
		summary: "Delete an Access Group",
		description:
			"Cascades connectors. Live brokers for this name then fail closed. Optional ?id= refuses the delete when the name now points at a different group.",
		tags: ["Agent Access"],
		responses: {
			200: { description: "Access Group removed" },
			404: { description: "Access Group not found" },
			409: { description: "ACCESS_TREE_CHANGED: confirmed id does not match the group at this name" },
		},
	}),
	zValidator("query", deleteAccessGroupQuerySchema),
	AgentVaultController.deleteAccessGroup,
);

app.post(
	"/access-groups/:name/integrations",
	describeRoute({
		operationId: "addAccessGroupIntegration",
		summary: "Attach a connector to an Access Group",
		tags: ["Agent Access"],
		responses: {
			201: {
				description: "Connector attached",
				content: { "application/json": { schema: resolver(accessGroupIntegrationSchema) } },
			},
		},
	}),
	zValidator("json", addAccessGroupIntegrationRequestSchema),
	AgentVaultController.addAccessGroupIntegration,
);

app.patch(
	"/access-groups/:name/integrations/:id",
	describeRoute({
		operationId: "updateAccessGroupIntegration",
		summary: "Update a connector on an Access Group",
		description: "Set or clear a custom logo_url. Empty string clears the custom logo so a catalog preset logo is used.",
		tags: ["Agent Access"],
		responses: {
			200: {
				description: "Connector updated",
				content: { "application/json": { schema: resolver(accessGroupIntegrationSchema) } },
			},
		},
	}),
	zValidator("json", updateAccessGroupIntegrationRequestSchema),
	AgentVaultController.updateAccessGroupIntegration,
);

app.delete(
	"/access-groups/:name/integrations/:id",
	describeRoute({
		operationId: "deleteAccessGroupIntegration",
		summary: "Remove a connector from an Access Group",
		tags: ["Agent Access"],
		responses: { 200: { description: "Connector removed" } },
	}),
	AgentVaultController.deleteAccessGroupIntegration,
);

app.get(
	"/access-groups/:name/oauth/:integration/start",
	describeRoute({
		operationId: "startAccessGroupOAuth",
		summary: "Start connector OAuth from the dashboard",
		description: "Same PKCE start as the CLI. Cookie sessions do not need the token_vault scope. Never includes tokens or client secrets.",
		tags: ["Agent Access"],
		responses: {
			200: {
				description: "Authorize URL",
				content: { "application/json": { schema: resolver(accessGroupOAuthStartResponseSchema) } },
			},
		},
	}),
	zValidator("query", oauthStartQuerySchema),
	AgentVaultController.startAccessGroupOAuth,
);

app.post(
	"/access-groups/:name/oauth/:integration/callback",
	describeRoute({
		operationId: "completeAccessGroupOAuth",
		summary: "Complete connector OAuth from the dashboard",
		description: "Exchanges the authorization code and stores the grant. The response never includes tokens.",
		tags: ["Agent Access"],
		responses: {
			200: {
				description: "Grant stored",
				content: { "application/json": { schema: resolver(accessGroupOAuthCallbackResponseSchema) } },
			},
		},
	}),
	zValidator("json", oauthCallbackRequestSchema),
	AgentVaultController.completeAccessGroupOAuth,
);

app.post(
	"/step-up",
	describeRoute({
		operationId: "beginMachineVaultStepUp",
		summary: "Start an Agent Vault step-up",
		description:
			"Stores a single-use state for the current user and returns a step-up authorize URL. Optional JSON body may include return_path. The browser returns to the web callback, then exchanges the code.",
		tags: ["Agent Vault"],
		responses: {
			200: {
				description: "Authorize URL, state, and return path",
				content: { "application/json": { schema: resolver(beginMachineVaultStepUpResponseSchema) } },
			},
			401: { description: "Authentication required" },
			403: { description: "Manager role required" },
		},
	}),
	zValidator("json", beginMachineVaultStepUpRequestSchema),
	AgentVaultController.beginStepUp,
);

app.post(
	"/step-up/cli",
	describeRoute({
		operationId: "completeCliMachineVaultStepUp",
		summary: "Complete a CLI broker step-up",
		description:
			"Checks the device-code challenge bound to this CLI DPoP key, verifies the step_up access token from that key, and records elevation for 5 minutes. A browser session cannot complete it.",
		tags: ["Agent Vault"],
		responses: {
			200: {
				description: "Elevation recorded for the CLI device",
				content: { "application/json": { schema: resolver(machineVaultStepUpCompleteResponseSchema) } },
			},
			400: { description: "STEP_UP_STATE_INVALID" },
			401: { description: "Authentication required or the token was rejected" },
			403: { description: "Different user, device, client, or missing step_up scope" },
		},
	}),
	zValidator("json", completeCliMachineVaultStepUpRequestSchema),
	AgentVaultController.completeCliStepUp,
);

app.post(
	"/step-up/exchange",
	describeRoute({
		operationId: "exchangeMachineVaultStepUp",
		summary: "Complete an Agent Vault step-up",
		description:
			"Verifies the stored state, exchanges the authorization code for the same user, and records elevation for 5 minutes.",
		tags: ["Agent Vault"],
		responses: {
			200: {
				description: "Elevation recorded",
				content: { "application/json": { schema: resolver(machineVaultStepUpCompleteResponseSchema) } },
			},
			400: { description: "STEP_UP_STATE_INVALID" },
			401: { description: "Authentication required or the code exchange failed" },
			403: { description: "The login was for a different user, client, or scope" },
		},
	}),
	zValidator("json", exchangeMachineVaultStepUpRequestSchema),
	AgentVaultController.exchangeStepUp,
);

export default app;
