import { enterpriseRouter } from "./router";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";

import { OrgFeaturesController } from "../controllers/org-features.controller";
import { platformAdminMiddleware } from "envsync-api/ports/middlewares";
import { errorResponseSchema } from "envsync-api/ports/validators-common";
import {
	orgFeatureGrantParamSchema,
	orgFeatureGrantResponseSchema,
	putOrgFeatureGrantRequestSchema,
} from "../validators/org-features.validator";

const app = enterpriseRouter();

app.use(platformAdminMiddleware());

const platformTokenParam = {
	name: "X-EnvSync-Platform-Token",
	in: "header" as const,
	required: true,
	schema: { type: "string" as const },
};

app.get(
	"/:orgId",
	describeRoute({
		operationId: "getOrgFeatureGrant",
		summary: "Get Organization Feature Grant",
		description:
			"Hosted platform API. A missing grant is the hosted developer floor (Developer plan, all control flags false). It is not an unrestricted full catalog.",
		tags: ["Org Features"],
		parameters: [platformTokenParam],
		responses: {
			200: {
				description: "Organization feature grant",
				content: { "application/json": { schema: resolver(orgFeatureGrantResponseSchema) } },
			},
			401: {
				description: "Invalid platform token",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			403: {
				description: "Not hosted",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("param", orgFeatureGrantParamSchema),
	OrgFeaturesController.get,
);

app.put(
	"/:orgId",
	describeRoute({
		operationId: "putOrgFeatureGrant",
		summary: "Replace Organization Feature Grant",
		description:
			"Patch plan and/or overlay_features. Omitted fields stay. Overlay is additive on the plan defaults and does not change numeric caps. Unknown catalog keys are dropped.",
		tags: ["Org Features"],
		parameters: [platformTokenParam],
		responses: {
			200: {
				description: "Organization feature grant replaced",
				content: { "application/json": { schema: resolver(orgFeatureGrantResponseSchema) } },
			},
			401: {
				description: "Invalid platform token",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			403: {
				description: "Not hosted",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("param", orgFeatureGrantParamSchema),
	zValidator("json", putOrgFeatureGrantRequestSchema),
	OrgFeaturesController.put,
);

app.delete(
	"/:orgId",
	describeRoute({
		operationId: "deleteOrgFeatureGrant",
		summary: "Delete Organization Feature Grant",
		description:
			"Resets the organization to the Developer plan with an empty overlay and all control flags false (agentic_vault, agent_chat, mcp_server, project_integrations).",
		tags: ["Org Features"],
		parameters: [platformTokenParam],
		responses: {
			200: {
				description:
					"Grant deleted; organization reset to the Developer plan with all control flags false",
				content: { "application/json": { schema: resolver(orgFeatureGrantResponseSchema) } },
			},
			401: {
				description: "Invalid platform token",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			403: {
				description: "Not hosted",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("param", orgFeatureGrantParamSchema),
	OrgFeaturesController.remove,
);

export default app;
