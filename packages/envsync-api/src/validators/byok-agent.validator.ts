import z from "zod";
import "zod-openapi/extend";

export const byokProbeRequestSchema = z
	.object({
		gateway_id: z.string().optional().openapi({ example: "gw_123" }),
	})
	.openapi({ ref: "ByokProbeRequest" });

export const byokProbeResponseSchema = z
	.object({
		ok: z.boolean().optional(),
		code: z.string().optional(),
		error: z.string().optional(),
		can_manage: z.boolean().optional(),
		gateway: z.unknown().optional(),
		gateways: z.array(z.unknown()).optional(),
		projects: z.array(z.unknown()).optional(),
	})
	.passthrough()
	.openapi({ ref: "ByokProbeResponse" });

export const byokContextResponseSchema = z
	.object({
		can_manage: z.boolean(),
		gateways: z.array(z.unknown()),
		projects: z.array(z.unknown()),
	})
	.passthrough()
	.openapi({ ref: "ByokContextResponse" });

export const byokCreateConversationRequestSchema = z
	.object({
		title: z.string().optional().openapi({ example: "New conversation" }),
		gateway_id: z.string().optional(),
		project_id: z.string().nullable().optional(),
	})
	.openapi({ ref: "ByokCreateConversationRequest" });

export const byokConversationResponseSchema = z
	.object({
		id: z.string(),
		org_id: z.string(),
		member_id: z.string(),
		gateway_id: z.string().nullable(),
		project_id: z.string().nullable(),
		title: z.string(),
		created_at: z.string(),
		updated_at: z.string(),
	})
	.openapi({ ref: "ByokConversationResponse" });

export const byokConversationEnvelopeSchema = z
	.object({ conversation: byokConversationResponseSchema })
	.openapi({ ref: "ByokConversationEnvelope" });

export const byokConversationsEnvelopeSchema = z
	.object({ conversations: z.array(byokConversationResponseSchema) })
	.openapi({ ref: "ByokConversationsEnvelope" });

export const byokConversationDetailResponseSchema = z
	.object({
		conversation: byokConversationResponseSchema,
		messages: z.array(z.unknown()),
	})
	.openapi({ ref: "ByokConversationDetailResponse" });

export const byokPinProjectRequestSchema = z
	.object({
		project_id: z.string().nullable().optional(),
	})
	.openapi({ ref: "ByokPinProjectRequest" });

export const byokStreamMessageRequestSchema = z
	.object({
		body: z.string().optional(),
		content: z.string().optional(),
		model: z.string().optional().openapi({ example: "gpt-4o-mini" }),
	})
	.passthrough()
	.openapi({ ref: "ByokStreamMessageRequest" });

export const byokConversationIdParamSchema = z
	.object({
		id: z.string().min(1),
	})
	.openapi({ ref: "ByokConversationIdParam" });
