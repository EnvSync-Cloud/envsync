import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { resolver } from "hono-openapi/zod";

import { FeatureFlagController } from "@/controllers/feature_flag.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";
import { errorResponseSchema } from "@/validators/common";
import { featureFlagsResponseSchema } from "@/validators/feature_flag.validator";

const app = new Hono();

app.use(authMiddleware());

app.get(
	"/",
	describeRoute({
		operationId: "getFeatureFlags",
		summary: "Get Feature Flags",
		description:
			"Feature flags resolved for the signed-in organization. The session org is the only evaluation key; a query or body org id is ignored. Values come from the self-hosted Flagsmith service and default to off when it is unreachable. Flags never change plan or entitlement gating. The response carries no key material, no override rules, and no other tenant's values.",
		tags: ["Feature Flags"],
		responses: {
			200: {
				description: "Flags evaluated for the session organization",
				content: { "application/json": { schema: resolver(featureFlagsResponseSchema) } },
			},
			401: { description: "Unauthorized", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	FeatureFlagController.index,
);

export default app;
