import z from "zod";
import "zod-openapi/extend";

const sourceScopeEnum = z.enum(["all", "roles", "agents"]);
const piiModeEnum = z.enum(["redact", "block"]);

const optionalLimit = z.union([z.number(), z.string(), z.null()]).optional();
const optionalInt = z.union([z.number(), z.string()]).optional();
const stringList = z.array(z.string()).max(200).optional();

export const createAiPolicyRequestSchema = z
	.object({
		gateway_id: z.string().min(1).openapi({ example: "gw_123" }),
		name: z.string().min(1).max(200).openapi({ example: "Engineering budget" }),
		description: z.string().max(2000).nullable().optional().openapi({ example: "Cap spend for the eng org role." }),
		enabled: z.boolean().optional().openapi({ example: true }),
		source_scope: sourceScopeEnum.optional().openapi({ example: "all" }),
		source_ids: stringList.openapi({ example: [] }),
		allowed_models: stringList.openapi({ example: ["gpt-4o-mini"] }),
		group_budget_limit: optionalLimit.openapi({ example: 50 }),
		individual_budget_limit: optionalLimit.openapi({ example: 10 }),
		budget_reset_days: optionalInt.openapi({ example: 30 }),
		group_token_limit: optionalLimit.openapi({ example: 1_000_000 }),
		individual_token_limit: optionalLimit.openapi({ example: 100_000 }),
		token_reset_days: optionalInt.openapi({ example: 1 }),
		pii_redaction_enabled: z.boolean().optional().openapi({ example: false }),
		pii_redaction_mode: piiModeEnum.optional().openapi({ example: "redact" }),
		prompt_capture_enabled: z.boolean().optional().openapi({ example: false }),
		prompt_capture_retention_days: optionalInt.openapi({ example: 30 }),
	})
	.openapi({ ref: "CreateAiPolicyRequest" });

export const updateAiPolicyRequestSchema = createAiPolicyRequestSchema
	.partial()
	.omit({ gateway_id: true })
	.extend({
		gateway_id: z.string().min(1).optional(),
	})
	.openapi({ ref: "UpdateAiPolicyRequest" });

export const aiPolicyResponseSchema = z
	.object({
		id: z.string(),
		org_id: z.string(),
		gateway_id: z.string(),
		name: z.string(),
		description: z.string().nullable(),
		enabled: z.boolean(),
		source_scope: sourceScopeEnum,
		source_ids: z.array(z.string()),
		allowed_models: z.array(z.string()),
		group_budget_limit: z.string().nullable(),
		individual_budget_limit: z.string().nullable(),
		budget_reset_days: z.number(),
		group_token_limit: z.number().nullable(),
		individual_token_limit: z.number().nullable(),
		token_reset_days: z.number(),
		pii_redaction_enabled: z.boolean(),
		pii_redaction_mode: piiModeEnum,
		prompt_capture_enabled: z.boolean(),
		prompt_capture_retention_days: z.number(),
		created_by: z.string(),
		created_at: z.string(),
		updated_at: z.string(),
	})
	.openapi({ ref: "AiPolicyResponse" });

export const aiPoliciesResponseSchema = z
	.object({
		policies: z.array(aiPolicyResponseSchema),
	})
	.openapi({ ref: "AiPoliciesResponse" });

export const aiPolicyCaptureSchema = z
	.object({
		id: z.string(),
		policy_id: z.string().nullable(),
		gateway_id: z.string().nullable(),
		identity_id: z.string().nullable(),
		model: z.string(),
		prompt_text: z.string(),
		response_summary: z.string().nullable(),
		created_at: z.string(),
		expires_at: z.string(),
	})
	.openapi({ ref: "AiPolicyCapture" });

export const aiPolicyCapturesResponseSchema = z
	.object({
		captures: z.array(aiPolicyCaptureSchema),
	})
	.openapi({ ref: "AiPolicyCapturesResponse" });
