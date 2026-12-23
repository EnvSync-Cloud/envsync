import { Hono } from "hono";

import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";

import { OnboardController } from "@/controllers/onboard.controller";
import { errorResponseSchema } from "@/validators/common";
import {
	bindOnboardBrowserResponseSchema,
	createOnboardOrgRequestBodySchema,
	createOnboardOrgResponseSchema,
	createOnboardSessionRequestBodySchema,
	createOnboardSessionResponseSchema,
	createOnboardWebSessionRequestBodySchema,
	createOnboardWebSessionResponseSchema,
	getOnboardSessionResponseSchema,
	getOnboardSessionStatusResponseSchema,
	onboardStatusResponseSchema,
	submitOnboardEmailRequestBodySchema,
	submitOnboardEmailResponseSchema,
	verifyOnboardOtpRequestBodySchema,
	verifyOnboardOtpResponseSchema,
} from "@/validators/onboard.validator";

const app = new Hono();

const errorResponses = {
	400: {
		description: "Bad request",
		content: { "application/json": { schema: resolver(errorResponseSchema) } },
	},
	403: {
		description: "Public signup disabled",
		content: { "application/json": { schema: resolver(errorResponseSchema) } },
	},
	500: {
		description: "Internal server error",
		content: { "application/json": { schema: resolver(errorResponseSchema) } },
	},
};

app.post(
	"/sessions",
	describeRoute({
		operationId: "createOnboardSession",
		summary: "Create onboarding session",
		description: "Start a hosted onboarding session for the CLI",
		tags: ["Onboard"],
		responses: {
			201: {
				description: "Session created",
				content: { "application/json": { schema: resolver(createOnboardSessionResponseSchema) } },
			},
			...errorResponses,
		},
	}),
	zValidator("json", createOnboardSessionRequestBodySchema),
	OnboardController.createSession,
);

app.get(
	"/sessions/:id",
	describeRoute({
		operationId: "getOnboardSession",
		summary: "Poll onboarding session",
		description: "CLI poll. Never returns tokens or OTP.",
		tags: ["Onboard"],
		responses: {
			200: {
				description: "Session status",
				content: { "application/json": { schema: resolver(getOnboardSessionResponseSchema) } },
			},
			...errorResponses,
		},
	}),
	OnboardController.poll,
);

app.get(
	"/sessions/:id/status",
	describeRoute({
		operationId: "getOnboardSessionStatus",
		summary: "Public onboarding status",
		description:
			"Pollable state machine for agents. Authenticate with X-EnvSync-Onboard-Poll. Never returns tokens or OTP.",
		tags: ["Onboard"],
		responses: {
			200: {
				description: "Public session status",
				content: { "application/json": { schema: resolver(getOnboardSessionStatusResponseSchema) } },
			},
			...errorResponses,
		},
	}),
	OnboardController.status,
);

app.post(
	"/sessions/:id/bind-browser",
	describeRoute({
		operationId: "bindOnboardBrowser",
		summary: "Bind the browser to an onboarding session",
		tags: ["Onboard"],
		responses: {
			200: {
				description: "Browser bound",
				content: { "application/json": { schema: resolver(bindOnboardBrowserResponseSchema) } },
			},
			...errorResponses,
		},
	}),
	OnboardController.bindBrowser,
);

app.post(
	"/sessions/:id/email",
	describeRoute({
		operationId: "submitOnboardEmail",
		summary: "Send a signup or login OTP",
		tags: ["Onboard"],
		responses: {
			200: {
				description: "OTP send acknowledged",
				content: { "application/json": { schema: resolver(submitOnboardEmailResponseSchema) } },
			},
			...errorResponses,
		},
	}),
	zValidator("json", submitOnboardEmailRequestBodySchema),
	OnboardController.submitEmail,
);

app.post(
	"/sessions/:id/otp/verify",
	describeRoute({
		operationId: "verifyOnboardOtp",
		summary: "Verify the onboarding OTP",
		tags: ["Onboard"],
		responses: {
			200: {
				description: "OTP accepted",
				content: { "application/json": { schema: resolver(verifyOnboardOtpResponseSchema) } },
			},
			...errorResponses,
		},
	}),
	zValidator("json", verifyOnboardOtpRequestBodySchema),
	OnboardController.verifyOtp,
);

app.post(
	"/sessions/:id/org",
	describeRoute({
		operationId: "createOnboardOrg",
		summary: "Create the organization for a new user",
		tags: ["Onboard"],
		responses: {
			200: {
				description: "Organization created",
				content: { "application/json": { schema: resolver(createOnboardOrgResponseSchema) } },
			},
			...errorResponses,
		},
	}),
	zValidator("json", createOnboardOrgRequestBodySchema),
	OnboardController.createOrg,
);

app.post(
	"/sessions/:id/web-session",
	describeRoute({
		operationId: "createOnboardWebSession",
		summary: "Mint a DPoP-bound dashboard session",
		tags: ["Onboard"],
		responses: {
			200: {
				description: "Dashboard session issued",
				content: { "application/json": { schema: resolver(createOnboardWebSessionResponseSchema) } },
			},
			...errorResponses,
		},
	}),
	zValidator("json", createOnboardWebSessionRequestBodySchema),
	OnboardController.createWebSession,
);

app.post(
	"/sessions/:id/cli-ready",
	describeRoute({
		operationId: "markOnboardCliReady",
		summary: "Mark CLI device login complete",
		tags: ["Onboard"],
		responses: {
			200: {
				description: "Session completed",
				content: { "application/json": { schema: resolver(onboardStatusResponseSchema) } },
			},
			...errorResponses,
		},
	}),
	OnboardController.markCliReady,
);

app.post(
	"/sessions/:id/deny",
	describeRoute({
		operationId: "denyOnboardSession",
		summary: "Cancel an onboarding session",
		tags: ["Onboard"],
		responses: {
			200: {
				description: "Session denied",
				content: { "application/json": { schema: resolver(onboardStatusResponseSchema) } },
			},
			...errorResponses,
		},
	}),
	OnboardController.deny,
);

export default app;
