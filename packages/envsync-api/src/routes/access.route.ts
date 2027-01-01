import { Hono, type Context } from "hono";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";

import { AccessController } from "@/controllers/access.controller";
import {
	loginUrlResponseSchema,
	callbackResponseSchema,
	cliSessionResponseSchema,
	completePasswordResetSchema,
	logoutUrlResponseSchema,
	refreshWebSessionRequestSchema,
	requestPasswordResetSchema,
	webSessionResponseSchema,
} from "@/validators/access.validator";
import { errorResponseSchema } from "@/validators/common";

const app = new Hono();

app.get(
	"/cli",
	describeRoute({
		operationId: "createCliLogin",
		summary: "Initiate CLI Login",
		description: "Generate authentication URL for CLI login",
		tags: ["Access"],
		responses: {
			201: {
				description: "CLI login initiated successfully.",
				content: {
					"application/json": {
						schema: resolver(loginUrlResponseSchema),
					},
				},
			},
			500: {
				description: "Internal server error",
				content: {
					"application/json": {
						schema: resolver(errorResponseSchema),
					},
				},
			},
		},
	}),
	AccessController.createCliLogin,
);

app.post(
	"/cli/session",
	describeRoute({
		operationId: "registerCliSession",
		summary: "Register CLI Session Device",
		description:
			"Record the CLI device for a DPoP-bound access token before later session requests. The proof is signed for this request and must match the token.",
		tags: ["Access"],
		responses: {
			200: {
				description: "CLI device registered",
				content: {
					"application/json": {
						schema: resolver(cliSessionResponseSchema),
					},
				},
			},
			401: {
				description: "DPoP proof or session token was not accepted",
				content: {
					"application/json": {
						schema: resolver(errorResponseSchema),
					},
				},
			},
		},
	}),
	AccessController.registerCliSession,
);

app.get(
	"/web",
	describeRoute({
		operationId: "createWebLogin",
		summary: "Create Web Login URL",
		description:
			"Generate an authentication URL for web login. Optional query social_pin is the opaque id returned by POST /api/auth/social/select for this tab. When it is present, the pin must still be in the selection store or the request fails closed and no authorize URL is issued.",
		tags: ["Access"],
		parameters: [
			{
				name: "social_pin",
				in: "query",
				required: false,
				schema: { type: "string" },
				description:
					"Opaque per-tab pin from the social organization chooser. Omit for sign-in that did not go through the chooser.",
			},
			{
				name: "code_challenge",
				in: "query",
				required: false,
				schema: { type: "string" },
				description:
					"PKCE S256 challenge. When set, the authorize URL includes code_challenge_method=S256.",
			},
			{
				name: "redirect_uri",
				in: "query",
				required: false,
				schema: { type: "string" },
				description:
					"Allowlisted redirect. Defaults to the dashboard callback. The landing card uses its own /auth URL so the code can be moved into the app fragment.",
			},
		],
		responses: {
			201: {
				description: "Web login URL created successfully",
				content: {
					"application/json": {
						schema: resolver(loginUrlResponseSchema),
					},
				},
			},
			401: {
				description: "Presented social pin is missing, expired, or already consumed",
				content: {
					"application/json": {
						schema: resolver(errorResponseSchema),
					},
				},
			},
			503: {
				description: "Selection store is temporarily unavailable",
				content: {
					"application/json": {
						schema: resolver(errorResponseSchema),
					},
				},
			},
			500: {
				description: "Internal server error",
				content: {
					"application/json": {
						schema: resolver(errorResponseSchema),
					},
				},
			},
		},
	}),
	AccessController.createWebLogin,
);

app.get("/web/dev-session", AccessController.createDevWebSession);

app.post(
	"/web/password",
	describeRoute({
		operationId: "passwordWebLogin",
		summary: "Mint a PKCE authorization code from email and password",
		description:
			"Confidential server-to-server call to Atrium. Returns one authorization code bound to the S256 code_challenge. Does not return access or refresh tokens. Atrium 0.2.0-rc.30 does not implement POST /oauth/password-code; that response is 501 ATRIUM_PASSWORD_CODE_UNSUPPORTED with no password-grant fallback.",
		tags: ["Access"],
		requestBody: {
			required: true,
			content: {
				"application/json": {
					schema: {
						type: "object",
						required: ["email", "password", "code_challenge", "code_challenge_method"],
						properties: {
							email: { type: "string" },
							password: { type: "string" },
							code_challenge: { type: "string" },
							code_challenge_method: { type: "string", enum: ["S256"] },
							redirect_uri: { type: "string" },
						},
					},
				},
			},
		},
		responses: {
			200: {
				description: "Authorization code minted",
				content: {
					"application/json": {
						schema: {
							type: "object",
							required: ["code"],
							properties: {
								code: { type: "string" },
								redirect_uri: { type: "string" },
							},
						},
					},
				},
			},
			401: { description: "Credentials rejected" },
			403: {
				description:
					"Atrium refused the password code because the account needs MFA, a browser password migration, or another browser step",
			},
			501: { description: "Atrium password-code endpoint is not available" },
		},
	}),
	AccessController.passwordWebLogin,
);

app.post(
	"/web/exchange",
	describeRoute({
		operationId: "exchangeWebLogin",
		summary: "Exchange Web Login Code",
		description:
			"Exchange an authorization code and a DPoP proof for a browser session. PKCE password-code exchange sends code and code_verifier; state is optional. The browser state-cookie flow sends code and state. The access token is returned once. The refresh token is stored in an HttpOnly cookie.",
		tags: ["Access"],
		requestBody: {
			required: true,
			content: {
				"application/json": {
					schema: {
						type: "object",
						required: ["code"],
						properties: {
							code: { type: "string" },
							state: { type: "string" },
							code_verifier: { type: "string" },
							redirect_uri: { type: "string" },
							device_label: { type: "string" },
						},
					},
				},
			},
		},
		responses: {
			200: {
				description: "Browser session created",
				content: {
					"application/json": {
						schema: resolver(webSessionResponseSchema),
					},
				},
			},
			400: {
				description: "Invalid login state",
				content: {
					"application/json": {
						schema: resolver(errorResponseSchema),
					},
				},
			},
			401: {
				description: "DPoP proof or code exchange failed",
				content: {
					"application/json": {
						schema: resolver(errorResponseSchema),
					},
				},
			},
		},
	}),
	AccessController.exchangeWebLogin,
);

app.post(
	"/web/refresh",
	describeRoute({
		operationId: "refreshWebSession",
		summary: "Refresh Web Session",
		description:
			"Rotate the browser refresh cookie and return a new DPoP-bound access token. The proof is signed for the identity token endpoint. When Atrium discovery advertises password_code_endpoint, a DPoP-Bind proof rotates the device key. Atrium 0.2.0-rc.30 does not advertise that endpoint, so the header is not forwarded and the current key is kept. Optional JSON body may include device_label.",
		tags: ["Access"],
		responses: {
			200: {
				description: "Access token refreshed",
				content: {
					"application/json": {
						schema: resolver(webSessionResponseSchema),
					},
				},
			},
			401: {
				description: "Session expired",
				content: {
					"application/json": {
						schema: resolver(errorResponseSchema),
					},
				},
			},
		},
	}),
	zValidator("json", refreshWebSessionRequestSchema),
	AccessController.refreshWebSession,
);

app.post(
	"/web/logout",
	describeRoute({
		operationId: "logoutWebLogin",
		summary: "Logout Web Session",
		description: "Clear API-managed web session cookies and return the identity logout URL",
		tags: ["Access"],
		responses: {
			200: {
				description: "Web logout prepared successfully",
				content: {
					"application/json": {
						schema: resolver(logoutUrlResponseSchema),
					},
				},
			},
			500: {
				description: "Internal server error",
				content: {
					"application/json": {
						schema: resolver(errorResponseSchema),
					},
				},
			},
		},
	}),
	AccessController.logoutWebLogin,
);

app.get(
	"/api",
	describeRoute({
		operationId: "createApiLogin",
		summary: "Create API Login URL",
		description: "Generate authentication URL for API login",
		tags: ["Access"],
		responses: {
			201: {
				description: "API login URL created successfully",
				content: {
					"application/json": {
						schema: resolver(loginUrlResponseSchema),
					},
				},
			},
			500: {
				description: "Internal server error",
				content: {
					"application/json": {
						schema: resolver(errorResponseSchema),
					},
				},
			},
		},
	}),
	AccessController.createApiLogin,
);

app.get(
	"/api/callback",
	describeRoute({
		operationId: "callbackApiLogin",
		summary: "API Login Callback",
		description: "Handle the API login callback",
		tags: ["Access"],
		parameters: [
			{
				name: "code",
				in: "query",
				required: true,
				schema: { type: "string" },
			},
		],
		responses: {
			200: {
				description: "API login callback successful",
				content: {
					"application/json": {
						schema: resolver(callbackResponseSchema),
					},
				},
			},
			500: {
				description: "Internal server error",
				content: {
					"application/json": {
						schema: resolver(errorResponseSchema),
					},
				},
			},
		},
	}),
	AccessController.callbackApiLogin,
);

app.post(
	"/password/forgot",
	describeRoute({
		operationId: "requestPasswordReset",
		summary: "Email a password reset link",
		description:
			"Asks Atrium to email a reset link. The response is the same when the mailbox is unknown, has no password, or was sent a link. SMTP and rate-limit failures are errors.",
		tags: ["Access"],
		responses: {
			200: {
				description: "Accepted. Does not reveal whether an account exists.",
				content: {
					"application/json": {
						schema: {
							type: "object",
							required: ["status"],
							properties: { status: { type: "string", enum: ["ok"] } },
						},
					},
				},
			},
			400: { description: "Email is missing or not an address" },
			403: { description: "Passwords are disabled" },
			429: { description: "Too many reset requests" },
			503: { description: "SMTP is not configured" },
		},
	}),
	zValidator("json", requestPasswordResetSchema, rejectForgotPassword),
	AccessController.requestPasswordReset,
);

app.post(
	"/password/reset",
	describeRoute({
		operationId: "completePasswordReset",
		summary: "Set a password with a reset token",
		description:
			"Forwards the token from the reset email to Atrium. Atrium's link opens {issuer}/reset?token=…, and the branded page sends the person to the landing /auth?mode=reset card.",
		tags: ["Access"],
		responses: {
			200: { description: "Password updated" },
			400: { description: "Token is invalid or the password does not meet the policy" },
			429: { description: "Too many reset attempts" },
		},
	}),
	zValidator("json", completePasswordResetSchema, rejectCompletePasswordReset),
	AccessController.completePasswordReset,
);

function rejectForgotPassword(
	result: { success: boolean },
	c: Context,
) {
	if (result.success) return;
	return c.json({ error: "Enter a valid email address.", code: "BAD_REQUEST" }, 400);
}

function rejectCompletePasswordReset(
	result: { success: boolean; error?: { issues: Array<{ path: Array<PropertyKey> }> } },
	c: Context,
) {
	if (result.success) return;
	const issues = result.error?.issues ?? [];
	const tokenIssue = issues.some(issue => issue.path[0] === "token");
	const passwordIssue = issues.some(issue => issue.path[0] === "password");
	if (passwordIssue && !tokenIssue) {
		return c.json({ error: "Enter a new password.", code: "BAD_REQUEST" }, 400);
	}
	return c.json(
		{ error: "That reset link is invalid or has expired.", code: "INVALID_TOKEN" },
		400,
	);
}

export default app;
