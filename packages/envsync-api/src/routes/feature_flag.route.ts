import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { resolver } from "hono-openapi/zod";

import { FeatureFlagController } from "@/controllers/feature_flag.controller";
import { authMiddleware } from "@/middlewares/auth.middleware";
import { requirePermission } from "@/middlewares/permission.middleware";
import { errorResponseSchema } from "@/validators/common";
import {
	featureFlagAdminResponseSchema,
	featureFlagsResponseSchema,
} from "@/validators/feature_flag.validator";

const app = new Hono();

app.use(authMiddleware());

app.get(
	"/",
	describeRoute({
		operationId: "getFeatureFlags",
		summary: "Get Feature Flags",
		description:
			"Feature flags evaluated for the signed-in organization and user. Values come from the self-hosted Flagsmith service and default to off when it is unreachable. Flags never change plan or entitlement gating. The response carries no key material.",
		tags: ["Feature Flags"],
		responses: {
			200: {
				description: "Flags evaluated for the signed-in identity",
				content: { "application/json": { schema: resolver(featureFlagsResponseSchema) } },
			},
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	FeatureFlagController.index,
);

app.get(
	"/admin",
	describeRoute({
		operationId: "listFeatureFlagsAdmin",
		summary: "List Feature Flags (Admin)",
		description:
			"Read-only listing of the flags known to the self-hosted Flagsmith service: state, kind, variants and the link to the Flagsmith admin. Changes are made in Flagsmith.",
		tags: ["Feature Flags"],
		responses: {
			200: {
				description: "Flag catalogue for the admin page",
				content: { "application/json": { schema: resolver(featureFlagAdminResponseSchema) } },
			},
			403: { description: "Forbidden", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	requirePermission("can_manage_org_settings", "org"),
	FeatureFlagController.admin,
);

export default app;
