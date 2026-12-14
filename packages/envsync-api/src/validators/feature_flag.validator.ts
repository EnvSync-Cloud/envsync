import z from "zod";

import "zod-openapi/extend";

export const featureFlagEvaluationSchema = z
	.object({
		enabled: z.boolean(),
		variant: z.string().nullable(),
		defaulted: z.boolean(),
	})
	.openapi({ ref: "FeatureFlagEvaluation" });

export const featureFlagsResponseSchema = z
	.object({
		flags: z.record(z.string(), featureFlagEvaluationSchema),
		degraded: z.boolean(),
		evaluated_for: z.object({
			org_id: z.string(),
			user_id: z.string(),
		}),
	})
	.openapi({ ref: "FeatureFlagsResponse" });

export const featureFlagDefinitionSchema = z
	.object({
		key: z.string(),
		name: z.string(),
		description: z.string(),
		enabled: z.boolean(),
		kind: z.enum(["boolean", "multivariate"]),
		variants: z.array(z.string()),
		default_variant: z.string().nullable(),
	})
	.openapi({ ref: "FeatureFlagDefinition" });

export const featureFlagAdminResponseSchema = z
	.object({
		flags: z.array(featureFlagDefinitionSchema),
		admin_url: z.string(),
		read_only: z.literal(true),
		degraded: z.boolean(),
	})
	.openapi({ ref: "FeatureFlagAdminResponse" });
