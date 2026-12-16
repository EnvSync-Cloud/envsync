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
