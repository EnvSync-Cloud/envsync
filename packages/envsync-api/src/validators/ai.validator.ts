import z from "zod";
import "zod-openapi/extend";

const priceRowSchema = z.object({
	model: z.string().min(1).max(200).openapi({ example: "gpt-4o-mini" }),
	input_per_million: z.number().nonnegative().openapi({ example: 0.15 }),
	output_per_million: z.number().nonnegative().openapi({ example: 0.6 }),
});

const pricePublicSchema = z.object({
	model: z.string(),
	input_per_million: z.string(),
	output_per_million: z.string(),
});

export const createAiGatewayRequestSchema = z
	.object({
		name: z.string().min(1).max(200).openapi({ example: "OpenAI production" }),
		provider: z.string().min(1).max(200).openapi({ example: "openai" }),
		base_url: z.string().nullable().optional().openapi({ example: "https://api.openai.com/v1" }),
		auth_group: z.string().nullable().optional().openapi({ example: "manager" }),
		step_up_required: z.boolean().optional().openapi({ example: false }),
		app_id: z.string().nullable().optional().openapi({ example: "app_123" }),
		allowed_models: z.array(z.string().min(1).max(200)).min(1).max(200).openapi({ example: ["gpt-4o-mini"] }),
		provider_key: z.string().min(1).openapi({ example: "sk-..." }),
		daily_spend_cap: z.union([z.number(), z.string()]).nullable().optional().openapi({
			example: 25,
			description: "Required at runtime. A missing cap is rejected with 422.",
		}),
		prices: z.array(priceRowSchema).optional(),
		is_default: z.boolean().optional().openapi({ example: true }),
	})
	.openapi({ ref: "CreateAiGatewayRequest" });

export const updateAiGatewayRequestSchema = z
	.object({
		name: z.string().min(1).max(200).optional(),
		provider: z.string().min(1).max(200).optional(),
		base_url: z.string().nullable().optional(),
		auth_group: z.string().nullable().optional(),
		step_up_required: z.boolean().optional(),
		app_id: z.string().nullable().optional(),
		allowed_models: z.array(z.string().min(1).max(200)).min(1).max(200).optional(),
		provider_key: z.string().optional(),
		daily_spend_cap: z.union([z.number(), z.string()]).optional(),
		prices: z.array(priceRowSchema).optional(),
		is_default: z.boolean().optional(),
	})
	.openapi({ ref: "UpdateAiGatewayRequest" });

export const aiGatewayResponseSchema = z
	.object({
		id: z.string(),
		org_id: z.string(),
		app_id: z.string().nullable(),
		name: z.string(),
		provider: z.string(),
		base_url: z.string().nullable(),
		auth_group: z.string().nullable(),
		step_up_required: z.boolean(),
		allowed_models: z.array(z.string()),
		key_hint: z.string().nullable(),
		daily_spend_cap: z.string().nullable(),
		is_default: z.boolean(),
		prices: z.array(pricePublicSchema),
		created_by: z.string(),
		created_at: z.string(),
		updated_at: z.string(),
	})
	.openapi({ ref: "AiGatewayResponse" });

export const aiGatewayEnvelopeSchema = z
	.object({ gateway: aiGatewayResponseSchema })
	.openapi({ ref: "AiGatewayEnvelope" });

export const aiGatewaysEnvelopeSchema = z
	.object({ gateways: z.array(aiGatewayResponseSchema) })
	.openapi({ ref: "AiGatewaysEnvelope" });

export const aiProvidersResponseSchema = z
	.object({
		providers: z.array(
			z.object({
				provider: z.string(),
				base_url: z.string(),
			}),
		),
	})
	.openapi({ ref: "AiProvidersResponse" });

export const aiGatewayAllowlistRequestSchema = z
	.object({
		host: z.string().min(1).openapi({ example: "ollama.internal" }),
	})
	.openapi({ ref: "AiGatewayAllowlistRequest" });

export const aiGatewayAllowlistQuerySchema = z
	.object({
		host: z.string().min(1).openapi({ example: "ollama.internal" }),
	})
	.openapi({ ref: "AiGatewayAllowlistQuery" });

export const aiGatewayAllowlistResponseSchema = z
	.object({
		host: z.string(),
	})
	.openapi({ ref: "AiGatewayAllowlistHost" });

export const aiGatewayAllowlistListSchema = z
	.object({
		hosts: z.array(z.string()),
	})
	.openapi({ ref: "AiGatewayAllowlistList" });

export const aiUsageGroupBySchema = z.enum(["model", "identity", "project", "day"]);

export const aiUsageQuerySchema = z
	.object({
		group_by: aiUsageGroupBySchema.optional().openapi({ example: "model" }),
	})
	.openapi({ ref: "AiUsageQuery" });

export const aiUsageRecordsQuerySchema = z
	.object({
		limit: z.union([z.string(), z.number()]).optional().openapi({ example: 200 }),
	})
	.openapi({ ref: "AiUsageRecordsQuery" });

const usageTotalsSchema = z.object({
	requests: z.number(),
	input_tokens: z.number(),
	output_tokens: z.number(),
	estimated_cost: z.string(),
	allowed: z.number(),
	denied: z.number(),
});

export const aiUsageReportResponseSchema = z
	.object({
		totals: usageTotalsSchema,
		group_by: z.string(),
		groups: z.array(
			usageTotalsSchema.extend({
				key: z.string(),
				label: z.string(),
			}),
		),
	})
	.openapi({ ref: "AiUsageReportResponse" });

export const aiUsageRecordsResponseSchema = z
	.object({
		records: z.array(z.record(z.unknown())),
	})
	.openapi({ ref: "AiUsageRecordsResponse" });

/**
 * OpenAI-compatible chat body plus EnvSync `gateway`. Extra vendor fields pass
 * through; runtime policy still enforces model, spend cap, and stream handling.
 */
export const aiChatCompletionsRequestSchema = z
	.object({
		model: z.string().optional().openapi({ example: "gpt-4o-mini" }),
		messages: z.array(z.unknown()).optional(),
		stream: z.boolean().optional().openapi({
			example: false,
			description: "When true, EnvSync forwards upstream SSE (text/event-stream) and records streamed usage.",
		}),
		gateway: z.string().optional().openapi({ example: "OpenAI production" }),
	})
	.passthrough()
	.openapi({ ref: "AiChatCompletionsRequest" });

export const aiChatCompletionsResponseSchema = z
	.object({
		id: z.string().optional(),
		choices: z.array(z.unknown()).optional(),
		usage: z.unknown().optional(),
		error: z.string().optional(),
		code: z.string().optional(),
	})
	.passthrough()
	.openapi({ ref: "AiChatCompletionsResponse" });

export const aiGatewayIdParamSchema = z
	.object({
		id: z.string().min(1),
	})
	.openapi({ ref: "AiGatewayIdParam" });
