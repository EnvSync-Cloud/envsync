import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";

import { AiController } from "@/controllers/ai.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";
import { errorResponseSchema } from "@/validators/common";
import {
	aiPoliciesResponseSchema,
	aiPolicyCapturesResponseSchema,
	aiPolicyResponseSchema,
	createAiPolicyRequestSchema,
	updateAiPolicyRequestSchema,
} from "@/validators/ai-policy.validator";

const app = new Hono();

app.use(authMiddleware());

app.post(
	"/gateways",
	describeRoute({
		operationId: "createAiGateway",
		summary: "Create AI Gateway",
		description:
			"Create an org-defined AI gateway. The provider key is sealed in miniKMS and never returned.",
		tags: ["AI Gateway"],
	}),
	AiController.createGateway,
);

app.get(
	"/gateways",
	describeRoute({
		operationId: "listAiGateways",
		summary: "List AI Gateways",
		description: "List the organization's AI gateways (no key material in any response).",
		tags: ["AI Gateway"],
	}),
	AiController.listGateways,
);

app.get(
	"/gateways/providers",
	describeRoute({
		operationId: "listAiProviders",
		summary: "List AI Providers",
		description: "Provider catalog for the gateway create flow. A non-empty base_url is the default upstream; an empty base_url means the operator must supply an https URL.",
		tags: ["AI Gateway"],
	}),
	AiController.listProviders,
);

app.get(
	"/gateways/allowlist",
	describeRoute({
		operationId: "listAiGatewayAllowlist",
		summary: "List allowlisted gateway hosts",
		description: "Hosts an admin allowlisted with Atrium step-up for self-hosted base URLs.",
		tags: ["AI Gateway"],
	}),
	AiController.listAllowlist,
);

app.post(
	"/gateways/allowlist",
	describeRoute({
		operationId: "allowlistAiGatewayHost",
		summary: "Allowlist a gateway host",
		description:
			"Allowlist a private or self-hosted base-URL host. Requires Atrium step-up; there is no local step-up grant.",
		tags: ["AI Gateway"],
	}),
	AiController.addAllowlist,
);

app.get(
	"/gateways/:id",
	describeRoute({
		operationId: "getAiGateway",
		summary: "Get AI Gateway",
		description: "Retrieve one AI gateway (no key material in the response).",
		tags: ["AI Gateway"],
	}),
	AiController.getGateway,
);

app.patch(
	"/gateways/:id",
	describeRoute({
		operationId: "updateAiGateway",
		summary: "Update AI Gateway",
		description: "Update an AI gateway. A provider_key rotates the sealed key.",
		tags: ["AI Gateway"],
	}),
	AiController.updateGateway,
);

app.delete(
	"/gateways/:id",
	describeRoute({
		operationId: "deleteAiGateway",
		summary: "Delete AI Gateway",
		description: "Delete an AI gateway and its price table.",
		tags: ["AI Gateway"],
	}),
	AiController.deleteGateway,
);

app.get(
	"/usage",
	describeRoute({
		operationId: "getAiUsage",
		summary: "AI usage report",
		description:
			"Usage totals and grouped report per model, identity, project or day. Metadata only.",
		tags: ["AI Gateway"],
	}),
	AiController.usage,
);

app.get(
	"/usage/records",
	describeRoute({
		operationId: "listAiUsageRecords",
		summary: "AI usage records",
		description: "Raw usage rows (metadata only; no prompt or response content exists).",
		tags: ["AI Gateway"],
	}),
	AiController.usageRecords,
);

app.post(
	"/v1/chat/completions",
	describeRoute({
		operationId: "aiChatCompletions",
		summary: "Chat completions through an AI gateway",
		description:
			"EnvSync attaches the sealed provider key and forwards the call. The caller never receives the key. Non-streaming only.",
		tags: ["AI Gateway"],
	}),
	AiController.chat,
);

app.post(
	"/chat/completions",
	describeRoute({
		operationId: "aiChatCompletionsAlias",
		summary: "Chat completions alias",
		description: "Alias of /v1/chat/completions.",
		tags: ["AI Gateway"],
	}),
	AiController.chat,
);

app.get(
	"/policies",
	describeRoute({
		operationId: "listAiPolicies",
		summary: "List AI gateway policies",
		description: "List organization AI gateway policies. Optional gateway_id filter. Org-scoped.",
		tags: ["AI Gateway"],
		responses: {
			200: {
				description: "Policies listed",
				content: { "application/json": { schema: resolver(aiPoliciesResponseSchema) } },
			},
			401: {
				description: "Authentication failed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	AiController.listPolicies,
);

app.post(
	"/policies",
	describeRoute({
		operationId: "createAiPolicy",
		summary: "Create AI gateway policy",
		description:
			"Create a route policy with source scope, budget/token limits, model allowlist, PII redaction, and prompt capture. Requires manage_ai_gateway.",
		tags: ["AI Gateway"],
		responses: {
			201: {
				description: "Policy created",
				content: { "application/json": { schema: resolver(aiPolicyResponseSchema) } },
			},
			422: {
				description: "Invalid policy",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("json", createAiPolicyRequestSchema),
	AiController.createPolicy,
);

app.get(
	"/policies/:id/captures",
	describeRoute({
		operationId: "listAiPolicyCaptures",
		summary: "List prompt captures for a policy",
		description:
			"Return unexpired, PII-redacted prompt captures. Requires manage_ai_gateway or audit access.",
		tags: ["AI Gateway"],
		responses: {
			200: {
				description: "Captures listed",
				content: { "application/json": { schema: resolver(aiPolicyCapturesResponseSchema) } },
			},
		},
	}),
	AiController.listPolicyCaptures,
);

app.patch(
	"/policies/:id",
	describeRoute({
		operationId: "updateAiPolicy",
		summary: "Update AI gateway policy",
		description: "Update a policy or toggle enabled. Requires manage_ai_gateway. Org-scoped.",
		tags: ["AI Gateway"],
		responses: {
			200: {
				description: "Policy updated",
				content: { "application/json": { schema: resolver(aiPolicyResponseSchema) } },
			},
		},
	}),
	zValidator("json", updateAiPolicyRequestSchema),
	AiController.updatePolicy,
);

app.delete(
	"/policies/:id",
	describeRoute({
		operationId: "deleteAiPolicy",
		summary: "Delete AI gateway policy",
		description: "Delete a policy. Requires manage_ai_gateway. Org-scoped.",
		tags: ["AI Gateway"],
	}),
	AiController.deletePolicy,
);

export default app;
