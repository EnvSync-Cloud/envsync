import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { ByokAgentController } from "@/controllers/byok_agent.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";

const app = new Hono();

app.use(authMiddleware());

app.post(
	"/probe",
	describeRoute({
		operationId: "probeByokAgent",
		summary: "Probe the member agent workspace",
		description:
			"Check the selected BYOK gateway. Responses carry key_hint only. The provider key is never returned.",
		tags: ["BYOK Agent"],
	}),
	ByokAgentController.probe,
);

app.get(
	"/context",
	describeRoute({
		operationId: "getByokAgentContext",
		summary: "Agent workspace context",
		description: "List gateway hints and projects for the member workspace. No key material.",
		tags: ["BYOK Agent"],
	}),
	ByokAgentController.context,
);

app.get(
	"/conversations",
	describeRoute({
		operationId: "listByokConversations",
		summary: "List agent conversations",
		description: "Conversations for the signed-in member. Each row stores a gateway id, never a provider key.",
		tags: ["BYOK Agent"],
	}),
	ByokAgentController.listConversations,
);

app.post(
	"/conversations",
	describeRoute({
		operationId: "createByokConversation",
		summary: "Create an agent conversation",
		description: "Store a conversation against one gateway. One gateway is selected automatically.",
		tags: ["BYOK Agent"],
	}),
	ByokAgentController.createConversation,
);

export default app;
