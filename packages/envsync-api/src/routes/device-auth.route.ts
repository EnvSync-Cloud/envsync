import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";
import { z } from "zod";

import { decideDeviceApproval, lookupDeviceApproval } from "@/helpers/device-approval";
import { AppError } from "@/libs/errors";
import { errorResponseSchema } from "@/validators/common";

async function deviceJson(c: Parameters<typeof lookupDeviceApproval>[0], work: () => Promise<unknown>) {
	try {
		return c.json(await work());
	} catch (error) {
		if (error instanceof AppError) {
			return c.json(
				{ error: error.message, code: error.code },
				error.statusCode as ContentfulStatusCode,
			);
		}
		throw error;
	}
}

const scopeSchema = z.object({
	name: z.string(),
	label: z.string(),
	description: z.string(),
	optional: z.boolean(),
});

const lookupResponseSchema = z.object({
	user_code: z.string(),
	client_name: z.string(),
	scopes: z.array(scopeSchema),
	status: z.literal("pending"),
	expires_at: z.string(),
	account: z.object({ email: z.string() }),
	csrf_token: z.string(),
});

const decisionResponseSchema = z.object({
	status: z.enum(["approved", "denied"]),
	user_code: z.string(),
});

const lookupRequestSchema = z.object({
	user_code: z.string().min(1).max(64),
	code: z.string().min(1).max(512).optional(),
	code_verifier: z.string().min(43).max(128).optional(),
	redirect_uri: z.string().min(1).max(512).optional(),
}).strict();

const decisionRequestSchema = z.object({
	user_code: z.string().min(1).max(64),
	decision: z.enum(["approve", "deny"]),
	optional_scopes: z.array(z.string().min(1).max(64)).max(8).optional(),
}).strict();

const app = new Hono();

app.use("*", async (c, next) => {
	c.header("Cache-Control", "no-store");
	c.header("Pragma", "no-cache");
	await next();
	c.header("Cache-Control", "no-store");
	c.header("Pragma", "no-cache");
});

app.post(
	"/device/lookup",
	describeRoute({
		operationId: "lookupDeviceAuthorization",
		summary: "Look up a pending device code",
		description:
			"Browser endpoint for the hosted device sign-in card. Exchanges a completed login for a short-lived approval session, then returns the client name and scopes. Does not return device_code, tokens, or a user id.",
		tags: ["Authentication"],
		responses: {
			200: {
				description: "Pending device grant",
				content: { "application/json": { schema: resolver(lookupResponseSchema) } },
			},
			400: {
				description: "Invalid or expired code",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			401: {
				description: "Sign-in is missing or no longer valid",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			403: {
				description: "Origin or CSRF check failed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			429: {
				description: "Too many attempts",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("json", lookupRequestSchema),
	async c => {
		const body = c.req.valid("json");
		return deviceJson(c, () => lookupDeviceApproval(c, body));
	},
);

app.post(
	"/device/decision",
	describeRoute({
		operationId: "decideDeviceAuthorization",
		summary: "Approve or deny a device code",
		description:
			"Consumes the browser-bound approval session and calls Atrium's confidential approve or deny endpoint. The user id comes from the verified login, never from this body. token_vault is granted only when optional_scopes includes it.",
		tags: ["Authentication"],
		responses: {
			200: {
				description: "Decision recorded",
				content: { "application/json": { schema: resolver(decisionResponseSchema) } },
			},
			409: {
				description: "The code is no longer pending, or this session was already used",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("json", decisionRequestSchema),
	async c => {
		const body = c.req.valid("json");
		return deviceJson(c, () => decideDeviceApproval(c, body));
	},
);

export default app;
