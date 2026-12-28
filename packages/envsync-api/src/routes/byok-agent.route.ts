import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";

import { ByokAgentController } from "@/controllers/byok_agent.controller";
import { flagGuard } from "@/middlewares/flag.middleware";
import { errorResponseSchema } from "@/validators/common";
import {
	byokContextResponseSchema,
	byokConversationDetailResponseSchema,
	byokConversationEnvelopeSchema,
	byokConversationIdParamSchema,
	byokConversationsEnvelopeSchema,
	byokCreateConversationRequestSchema,
	byokPinProjectRequestSchema,
	byokProbeRequestSchema,
	byokProbeResponseSchema,
	byokStreamMessageRequestSchema,
} from "@/validators/byok-agent.validator";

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
		responses: {
			200: {
				description: "Probe result",
				content: { "application/json": { schema: resolver(byokProbeResponseSchema) } },
			},
		},
	}),
	zValidator("json", byokProbeRequestSchema),
	ByokAgentController.probe,
);

app.get(
	"/context",
	describeRoute({
		operationId: "getByokAgentContext",
		summary: "Agent workspace context",
		description: "List gateway hints and projects for the member workspace. No key material.",
		tags: ["BYOK Agent"],
		responses: {
			200: {
				description: "Workspace context",
				content: { "application/json": { schema: resolver(byokContextResponseSchema) } },
			},
		},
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
		responses: {
			200: {
				description: "Conversations listed",
				content: { "application/json": { schema: resolver(byokConversationsEnvelopeSchema) } },
			},
		},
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
		responses: {
			201: {
				description: "Conversation created",
				content: { "application/json": { schema: resolver(byokConversationEnvelopeSchema) } },
			},
		},
	}),
	zValidator("json", byokCreateConversationRequestSchema),
	ByokAgentController.createConversation,
);

app.get(
	"/conversations/:id",
	describeRoute({
		operationId: "getByokConversation",
		summary: "Get an agent conversation",
		description: "Messages for the signed-in member. Another member receives 404. No key material.",
		tags: ["BYOK Agent"],
		responses: {
			200: {
				description: "Conversation retrieved",
				content: { "application/json": { schema: resolver(byokConversationDetailResponseSchema) } },
			},
			404: {
				description: "Conversation not found",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("param", byokConversationIdParamSchema),
	ByokAgentController.getConversation,
);

app.patch(
	"/conversations/:id",
	describeRoute({
		operationId: "pinByokConversationProject",
		summary: "Pin a project on an agent conversation",
		description:
			"Stores project_id for the signed-in member. Another member receives 404. The body is the project id only. Inference uses the pin for read-only project tools.",
		tags: ["BYOK Agent"],
		responses: {
			200: {
				description: "Project pinned",
				content: { "application/json": { schema: resolver(byokConversationEnvelopeSchema) } },
			},
		},
	}),
	zValidator("param", byokConversationIdParamSchema),
	zValidator("json", byokPinProjectRequestSchema),
	ByokAgentController.pinProject,
);

app.delete(
	"/conversations/:id",
	describeRoute({
		operationId: "deleteByokConversation",
		summary: "Delete an agent conversation",
		description:
			"Delete a conversation owned by the signed-in member. Another member receives 404. Messages cascade.",
		tags: ["BYOK Agent"],
		responses: {
			204: { description: "Conversation deleted" },
		},
	}),
	zValidator("param", byokConversationIdParamSchema),
	ByokAgentController.deleteConversation,
);

app.post(
	"/conversations/:id/messages",
	describeRoute({
		operationId: "streamByokMessage",
		summary: "Stream an agent reply",
		description:
			"The member must own the conversation. The response is an SSE stream of token events, read-only project tool events, a follow-up completion after tool results, and a final done event. Optional body.model must be in the gateway allowed_models list. The provider key is attached server-side and is never written to a frame.",
		tags: ["BYOK Agent"],
		responses: {
			200: {
				description: "SSE stream",
				content: { "text/event-stream": { schema: resolver(byokStreamMessageRequestSchema) } },
			},
		},
	}),
	zValidator("param", byokConversationIdParamSchema),
	zValidator("json", byokStreamMessageRequestSchema),
	ByokAgentController.postMessage,
);

export default app;
