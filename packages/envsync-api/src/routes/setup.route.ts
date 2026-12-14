import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";
import { z } from "zod";

import { firstVisitClosedResponse, SetupController } from "@/controllers/setup.controller";
import { setupTokenMiddleware } from "@/middlewares/setup-token.middleware";
import { errorResponseSchema } from "@/validators/common";

import "zod-openapi/extend";

const createSetupOrgBodySchema = z
	.object({
		org_name: z.string().min(1).max(120),
		org_slug: z.string().min(1).max(120).optional(),
		admin_email: z.string().email(),
		admin_full_name: z.string().min(1).max(200).optional(),
		admin_password: z.string().min(8),
	})
	.openapi({ ref: "CreateSetupOrgRequest" });

const createFirstVisitBodySchema = z
	.object({
		org_name: z.string().max(120).optional(),
		org_slug: z.string().max(120).optional(),
		admin_email: z.string().max(200).optional(),
		admin_full_name: z.string().max(200).optional(),
		admin_password: z.string().max(200).optional(),
	})
	.openapi({ ref: "CreateFirstVisitRequest" });

const setupStatusSchema = z
	.object({
		deployment_mode: z.enum(["hosted", "selfhosted"]),
		edition: z.enum(["oss", "enterprise"]),
		org_count: z.number(),
		max_orgs: z.number().nullable(),
		can_create_organization: z.boolean(),
		first_org_ready: z.boolean(),
		channel: z.string(),
	})
	.openapi({ ref: "SetupStatusResponse" });

const firstVisitStatusSchema = z
	.object({
		first_visit: z.boolean(),
		deployment_mode: z.enum(["hosted", "selfhosted"]),
		edition: z.enum(["oss", "enterprise"]),
		setup_token_required: z.boolean(),
	})
	.openapi({ ref: "FirstVisitStatusResponse" });

const firstVisitCreateResponseSchema = z.object({
	message: z.string(),
	org_id: z.string(),
	admin_user_id: z.string(),
	source: z.string(),
	first_org: z.boolean(),
});

const app = new Hono();

app.use("/first-visit", async (c, next) => {
	const closed = await firstVisitClosedResponse(c);
	if (closed) return closed;
	await next();
});
app.use("/first-visit", setupTokenMiddleware({ requireToken: false }));
app.use("/status", setupTokenMiddleware());
app.use("/org", setupTokenMiddleware());

app.get(
	"/first-visit",
	describeRoute({
		operationId: "getFirstVisitStatus",
		summary: "First-visit setup status (self-host)",
		description:
			"Reports whether this install still needs its first organization. Once any organization exists, returns 409 without a setup token. While the install is empty, requires the setup token only when ENVSYNC_SETUP_TOKEN is configured.",
		tags: ["Setup"],
		responses: {
			200: {
				description: "First-visit status",
				content: { "application/json": { schema: resolver(firstVisitStatusSchema) } },
			},
			401: {
				description: "Invalid setup token",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			409: {
				description: "Install already has an organization",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	SetupController.firstVisitStatus,
);

app.post(
	"/first-visit",
	describeRoute({
		operationId: "createFirstVisitOrganization",
		summary: "Create the first organization on an empty self-host install",
		description:
			"Guided /setup path. Closes forever with 409 once any organization exists; concurrent claims resolve to exactly one winner.",
		tags: ["Setup"],
		responses: {
			201: {
				description: "Organization created",
				content: { "application/json": { schema: resolver(firstVisitCreateResponseSchema) } },
			},
			400: {
				description: "Invalid request",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			401: {
				description: "Invalid setup token",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			403: {
				description: "Channel forbidden",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			409: {
				description: "Setup already complete or in progress",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("json", createFirstVisitBodySchema),
	SetupController.createFirstVisit,
);

app.get(
	"/status",
	describeRoute({
		operationId: "getSetupStatus",
		summary: "Operator setup status (self-host)",
		tags: ["Setup"],
		responses: {
			200: {
				description: "Setup status",
				content: { "application/json": { schema: resolver(setupStatusSchema) } },
			},
			401: {
				description: "Invalid setup token",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	SetupController.status,
);

app.post(
	"/org",
	describeRoute({
		operationId: "createSetupOrganization",
		summary: "Create organization via operator setup token (self-host only)",
		tags: ["Setup"],
		responses: {
			201: {
				description: "Organization created",
				content: {
					"application/json": {
						schema: resolver(
							z.object({
								message: z.string(),
								org_id: z.string(),
								admin_user_id: z.string(),
								source: z.string(),
								first_org: z.boolean(),
							}),
						),
					},
				},
			},
			400: {
				description: "Invalid request",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			401: {
				description: "Invalid setup token",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			403: {
				description: "Channel forbidden",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("json", createSetupOrgBodySchema),
	SetupController.createOrg,
);

export default app;
