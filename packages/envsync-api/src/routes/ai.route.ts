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
import {
	aiChatCompletionsRequestSchema,
	aiChatCompletionsResponseSchema,
	aiGatewayAllowlistListSchema,
	aiGatewayAllowlistQuerySchema,
	aiGatewayAllowlistRequestSchema,
	aiGatewayAllowlistResponseSchema,
	aiGatewayEnvelopeSchema,
	aiGatewayIdParamSchema,
	aiGatewaysEnvelopeSchema,
	aiProvidersResponseSchema,
	aiUsageQuerySchema,
	aiUsageRecordsQuerySchema,
	aiUsageRecordsResponseSchema,
	aiUsageReportResponseSchema,
	createAiGatewayRequestSchema,
	updateAiGatewayRequestSchema,
} from "@/validators/ai.validator";

const app = new Hono();

app.use(authMiddleware());

const jsonError = (description: string) => ({
	description,
	content: { "application/json": { schema: resolver(errorResponseSchema) } },
});

app.post(
	"/gateways",
	describeRoute({
		operationId: "createAiGateway",
		summary: "Create AI Gateway",
		description:
			"Create an org-defined AI gateway. The first gateway becomes the organization default. The provider key is sealed in miniKMS and never returned.",
		tags: ["AI Gateway"],
		responses: {
			201: {
				description: "Gateway created",
				content: { "application/json": { schema: resolver(aiGatewayEnvelopeSchema) } },
			},
			401: jsonError("Authentication failed"),
			422: jsonError("Invalid gateway"),
		},
	}),
	zValidator("json", createAiGatewayRequestSchema),
	AiController.createGateway,
);

app.get(
	"/gateways",
	describeRoute({
		operationId: "listAiGateways",
		summary: "List AI Gateways",
		description: "List the organization's AI gateways (no key material in any response).",
		tags: ["AI Gateway"],
		responses: {
			200: {
				description: "Gateways listed",
				content: { "application/json": { schema: resolver(aiGatewaysEnvelopeSchema) } },
			},
			401: jsonError("Authentication failed"),
		},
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
		responses: {
			200: {
				description: "Provider catalog",
				content: { "application/json": { schema: resolver(aiProvidersResponseSchema) } },
			},
		},
	}),
	AiController.listProviders,
);

app.get(
	"/gateways/allowlist",
	describeRoute({
		operationId: "listAiGatewayAllowlist",
		summary: "List allowlisted gateway hosts",
		description: "Hosts an admin allowlisted with step-up verification for self-hosted base URLs.",
		tags: ["AI Gateway"],
		responses: {
			200: {
				description: "Allowlisted hosts",
				content: { "application/json": { schema: resolver(aiGatewayAllowlistListSchema) } },
			},
		},
	}),
	AiController.listAllowlist,
);

app.post(
	"/gateways/allowlist",
	describeRoute({
		operationId: "allowlistAiGatewayHost",
		summary: "Allowlist a gateway host",
		description:
			"Allowlist a private or self-hosted base-URL host. Requires step-up verification; there is no local step-up grant.",
		tags: ["AI Gateway"],
		responses: {
			201: {
				description: "Host allowlisted",
				content: { "application/json": { schema: resolver(aiGatewayAllowlistResponseSchema) } },
			},
			403: jsonError("Step-up required"),
		},
	}),
	zValidator("json", aiGatewayAllowlistRequestSchema),
	AiController.addAllowlist,
);

app.delete(
	"/gateways/allowlist",
	describeRoute({
		operationId: "removeAiGatewayAllowlistHost",
		summary: "Remove an allowlisted gateway host",
		description: "Remove a host from the private-base-URL allowlist.",
		tags: ["AI Gateway"],
		responses: {
			204: { description: "Host removed" },
		},
	}),
	zValidator("query", aiGatewayAllowlistQuerySchema),
	AiController.removeAllowlist,
);

app.get(
	"/gateways/:id",
	describeRoute({
		operationId: "getAiGateway",
		summary: "Get AI Gateway",
		description: "Retrieve one AI gateway (no key material in the response).",
		tags: ["AI Gateway"],
		responses: {
			200: {
				description: "Gateway retrieved",
				content: { "application/json": { schema: resolver(aiGatewayEnvelopeSchema) } },
			},
		},
	}),
	zValidator("param", aiGatewayIdParamSchema),
	AiController.getGateway,
);

app.patch(
	"/gateways/:id",
	describeRoute({
		operationId: "updateAiGateway",
		summary: "Update AI Gateway",
		description:
			"Update an AI gateway. A provider_key rotates the sealed key. is_default: true marks this gateway as the organization default for unnamed proxy calls.",
		tags: ["AI Gateway"],
		responses: {
			200: {
				description: "Gateway updated",
				content: { "application/json": { schema: resolver(aiGatewayEnvelopeSchema) } },
			},
		},
	}),
	zValidator("param", aiGatewayIdParamSchema),
	zValidator("json", updateAiGatewayRequestSchema),
	AiController.updateGateway,
);

app.delete(
	"/gateways/:id",
	describeRoute({
		operationId: "deleteAiGateway",
		summary: "Delete AI Gateway",
		description: "Delete an AI gateway and its price table. If it was the default, the oldest remaining gateway becomes default.",
		tags: ["AI Gateway"],
		responses: {
			204: { description: "Gateway deleted" },
		},
	}),
	zValidator("param", aiGatewayIdParamSchema),
	AiController.deleteGateway,
);

app.get(
	"/usage",
	describeRoute({
		operationId: "getAiUsage",
		summary: "AI usage report",
		description:
			"Usage totals and grouped report per model, identity, project or day. Metadata only. Estimated cost is not a bill.",
		tags: ["AI Gateway"],
		responses: {
			200: {
				description: "Usage report",
				content: { "application/json": { schema: resolver(aiUsageReportResponseSchema) } },
			},
		},
	}),
	zValidator("query", aiUsageQuerySchema),
	AiController.usage,
);

app.get(
	"/usage/records",
	describeRoute({
		operationId: "listAiUsageRecords",
		summary: "AI usage records",
		description: "Raw usage rows (metadata only; no prompt or response content exists).",
		tags: ["AI Gateway"],
		responses: {
			200: {
				description: "Usage records",
				content: { "application/json": { schema: resolver(aiUsageRecordsResponseSchema) } },
			},
		},
	}),
	zValidator("query", aiUsageRecordsQuerySchema),
	AiController.usageRecords,
);

const chatCompletionsDescription =
	"OpenAI-compatible chat completions. EnvSync attaches the sealed provider key and never returns it. "
	+ "stream: true forwards upstream SSE (text/event-stream) and records streamed usage when the provider sends it. "
	+ "JSON denials (policy, spend cap, allowlist, auth) stay JSON even when stream is requested. "
	+ "x-envsync-gateway or body.gateway selects a gateway; unnamed multi-gateway calls use the organization default.";

app.post(
	"/v1/chat/completions",
	describeRoute({
		operationId: "aiChatCompletions",
		summary: "Chat completions through an AI gateway",
		description: chatCompletionsDescription,
		tags: ["AI Gateway"],
		responses: {
			200: {
				description: "Completion or SSE stream",
				content: {
					"application/json": { schema: resolver(aiChatCompletionsResponseSchema) },
					"text/event-stream": { schema: resolver(aiChatCompletionsResponseSchema) },
				},
			},
			401: jsonError("Authentication failed"),
			403: jsonError("Denied by policy"),
			422: jsonError("Gateway required"),
		},
	}),
	zValidator("json", aiChatCompletionsRequestSchema),
	AiController.chat,
);

app.post(
	"/chat/completions",
	describeRoute({
		operationId: "aiChatCompletionsAlias",
		summary: "Chat completions alias",
		description: `Alias of /v1/chat/completions. ${chatCompletionsDescription}`,
		tags: ["AI Gateway"],
		responses: {
			200: {
				description: "Completion or SSE stream",
				content: {
					"application/json": { schema: resolver(aiChatCompletionsResponseSchema) },
					"text/event-stream": { schema: resolver(aiChatCompletionsResponseSchema) },
				},
			},
		},
	}),
	zValidator("json", aiChatCompletionsRequestSchema),
	AiController.chat,
);

const anthropicProxyDescription =
	"Anthropic Messages proxy. EnvSync attaches the sealed provider key as x-api-key and never returns it. "
	+ "Preserves anthropic-version, anthropic-beta, content-type, status, and SSE. "
	+ "JSON denials (policy, spend cap, allowlist, auth) stay JSON even when stream is requested. "
	+ "x-envsync-gateway or body.gateway selects a gateway.";

app.post(
	"/anthropic/v1/messages",
	describeRoute({
		operationId: "aiAnthropicMessages",
		summary: "Anthropic messages through an AI gateway",
		description: anthropicProxyDescription,
		tags: ["AI Gateway"],
		responses: {
			200: {
				description: "Message or SSE stream",
				content: {
					"application/json": { schema: resolver(aiChatCompletionsResponseSchema) },
					"text/event-stream": { schema: resolver(aiChatCompletionsResponseSchema) },
				},
			},
			401: jsonError("Authentication failed"),
			403: jsonError("Denied by policy"),
			404: jsonError("Gateway not found"),
			422: jsonError("Gateway required"),
		},
	}),
	AiController.anthropicProxy,
);

app.post(
	"/anthropic/v1/messages/count_tokens",
	describeRoute({
		operationId: "aiAnthropicCountTokens",
		summary: "Anthropic count_tokens through an AI gateway",
		description: anthropicProxyDescription,
		tags: ["AI Gateway"],
		responses: {
			200: {
				description: "Token count",
				content: { "application/json": { schema: resolver(aiChatCompletionsResponseSchema) } },
			},
			401: jsonError("Authentication failed"),
			403: jsonError("Denied by policy"),
		},
	}),
	AiController.anthropicProxy,
);

app.all("/anthropic", AiController.anthropicProxy);
app.all("/anthropic/*", AiController.anthropicProxy);

const modelProxyDescription =
	"Generic model-provider proxy. Forwards the path after /api/ai/model to the gateway base URL "
	+ "with stored credentials (Bearer or provider-specific). Preserves query string, method, "
	+ "content-type, status, and SSE. x-envsync-gateway or body.gateway selects a gateway.";

app.post(
	"/model/:path{.+}",
	describeRoute({
		operationId: "aiModelProxy",
		summary: "Generic model provider proxy",
		description: modelProxyDescription,
		tags: ["AI Gateway"],
		responses: {
			200: {
				description: "Upstream response or SSE stream",
				content: {
					"application/json": { schema: resolver(aiChatCompletionsResponseSchema) },
					"text/event-stream": { schema: resolver(aiChatCompletionsResponseSchema) },
				},
			},
			401: jsonError("Authentication failed"),
			403: jsonError("Denied by policy"),
			404: jsonError("Gateway not found"),
			422: jsonError("Gateway required"),
		},
	}),
	AiController.modelProxy,
);

app.all("/model", AiController.modelProxy);
app.all("/model/:path{.+}", AiController.modelProxy);
app.all("/model/*", AiController.modelProxy);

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
		responses: {
			204: { description: "Policy deleted" },
		},
	}),
	AiController.deletePolicy,
);

export default app;
