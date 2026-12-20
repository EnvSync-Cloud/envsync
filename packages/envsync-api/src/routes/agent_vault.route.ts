import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { validator as zValidator } from "hono-openapi/zod";

import { AgentVaultController } from "@/controllers/agent_vault.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";
import { cliMiddleware } from "@/middlewares/cli.middleware";
import { flagGuard } from "@/middlewares/flag.middleware";
import {
	createMachineIdentityRequestSchema,
	machineAuditQuerySchema,
	machineIdentityPolicyRequestSchema,
	openBrokerSessionRequestSchema,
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
			"Create a short-lived, device-bound machine identity for an agent or CI job. Requires Atrium step-up. The token is returned once and never again.",
		tags: ["Agent Vault"],
		responses: {
			201: { description: "Identity created; token returned exactly once" },
			403: { description: "STEP_UP_REQUIRED with the Atrium authorize_url, or role denied" },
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
		description: "Requires Atrium step-up. The new token is returned once.",
		tags: ["Agent Vault"],
		responses: {
			200: { description: "New token issued" },
			403: { description: "STEP_UP_REQUIRED with the Atrium authorize_url" },
		},
	}),
	AgentVaultController.rotateIdentity,
);

app.post(
	"/identities/:id/revoke",
	describeRoute({
		operationId: "revokeMachineIdentity",
		summary: "Revoke a machine identity",
		description: "Requires Atrium step-up. The token fails on its next use.",
		tags: ["Agent Vault"],
		responses: {
			200: { description: "Identity revoked" },
			403: { description: "STEP_UP_REQUIRED with the Atrium authorize_url" },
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
			"Deny by default: only listed project/environment/path/action tuples are allowed. Requires Atrium step-up.",
		tags: ["Agent Vault"],
		responses: {
			201: { description: "Policy stored" },
			403: { description: "STEP_UP_REQUIRED with the Atrium authorize_url" },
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
		description: "Requires Atrium step-up.",
		tags: ["Agent Vault"],
		responses: {
			200: { description: "Policy removed" },
			403: { description: "STEP_UP_REQUIRED with the Atrium authorize_url" },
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

app.post(
	"/step-up",
	describeRoute({
		operationId: "beginMachineVaultStepUp",
		summary: "Start an Agent Vault step-up",
		description:
			"Stores a single-use state for the current user and returns an Atrium authorize URL. The browser returns to the web callback, then exchanges the code.",
		tags: ["Agent Vault"],
		responses: {
			200: { description: "Authorize URL, state, and return path" },
			401: { description: "Authentication required" },
			403: { description: "Manager role required" },
		},
	}),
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
			200: { description: "Elevation recorded for the CLI device" },
			400: { description: "STEP_UP_STATE_INVALID" },
			401: { description: "Authentication required or the token was rejected" },
			403: { description: "Different user, device, client, or missing step_up scope" },
		},
	}),
	AgentVaultController.completeCliStepUp,
);

app.post(
	"/step-up/exchange",
	describeRoute({
		operationId: "exchangeMachineVaultStepUp",
		summary: "Complete an Agent Vault step-up",
		description:
			"Verifies the stored state, exchanges the Atrium code for the same user, and records elevation for 5 minutes.",
		tags: ["Agent Vault"],
		responses: {
			200: { description: "Elevation recorded" },
			400: { description: "STEP_UP_STATE_INVALID" },
			401: { description: "Authentication required or the code exchange failed" },
			403: { description: "The login was for a different user, client, or scope" },
		},
	}),
	AgentVaultController.exchangeStepUp,
);

export default app;
