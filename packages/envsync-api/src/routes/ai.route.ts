import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { AiController } from "@/controllers/ai.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";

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

export default app;
