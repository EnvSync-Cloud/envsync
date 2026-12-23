import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { ByokAgentController } from "@/controllers/byok_agent.controller";
import { flagGuard } from "@/middlewares/flag.middleware";

const app = new Hono();

// Auth is inherited from the sibling `/ai` mount (`ai.route.ts`). A second
// authMiddleware here would claim the same DPoP jti twice (DPOP_REPLAYED).
app.use(flagGuard("agent_chat"));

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

app.get(
	"/conversations/:id",
	describeRoute({
		operationId: "getByokConversation",
		summary: "Get an agent conversation",
		description: "Messages for the signed-in member. Another member receives 404. No key material.",
		tags: ["BYOK Agent"],
	}),
	ByokAgentController.getConversation,
);

app.patch(
	"/conversations/:id",
	describeRoute({
		operationId: "pinByokConversationProject",
		summary: "Pin a project on an agent conversation",
		description:
			"Stores project_id for the signed-in member. Another member receives 404. The body is the project id only.",
		tags: ["BYOK Agent"],
	}),
	ByokAgentController.pinProject,
);

app.post(
	"/conversations/:id/messages",
	describeRoute({
		operationId: "streamByokMessage",
		summary: "Stream an agent reply",
		description:
			"The member must own the conversation. The response is an SSE stream of token events, read-only project tool events, and a final done event. The provider key is attached server-side and is never written to a frame.",
		tags: ["BYOK Agent"],
	}),
	ByokAgentController.postMessage,
);

export default app;
