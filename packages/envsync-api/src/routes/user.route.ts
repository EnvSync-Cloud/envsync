import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";

import type { Context, MiddlewareHandler, Next } from "hono";
import { authMiddleware } from "@/middlewares/auth.middleware";
import { requirePermission } from "@/middlewares/permission.middleware";
import { UserController } from "@/controllers/user.controller";
import {
	userResponseSchema,
	usersResponseSchema,
	updateUserRequestSchema,
	updateRoleRequestSchema,
	accountSecurityResponseSchema,
	accountMessageResponseSchema,
	setOwnPasswordRequestSchema,
	confirmMfaRequestSchema,
	disableMfaRequestSchema,
	mfaSetupResponseSchema,
	passkeysResponseSchema,
	passkeyBeginResponseSchema,
	passkeyViewSchema,
	finishPasskeyRequestSchema,
	renamePasskeyRequestSchema,
} from "@/validators/user.validator";
import { errorResponseSchema } from "@/validators/common";
import { cliMiddleware } from "@/middlewares/cli.middleware";

const app = new Hono();

const interactiveSession: MiddlewareHandler = async (c, next) => {
	const authType = c.get("auth_type");
	if (authType === "api_key" || authType === "service_token") {
		return c.json(
			{
				error: "Sign-in settings require an interactive session.",
				code: "INTERACTIVE_SESSION_REQUIRED",
			},
			403,
		);
	}
	await next();
};

app.use(authMiddleware());
app.use(cliMiddleware());

app.get(
	"/me/security",
	describeRoute({
		operationId: "getAccountSecurity",
		summary: "Get the current account's sign-in settings",
		description: "Name parts, whether a password is set, authenticator status, and linked sign-in methods.",
		tags: ["Users"],
		responses: {
			200: {
				description: "Account security",
				content: { "application/json": { schema: resolver(accountSecurityResponseSchema) } },
			},
		},
	}),
	interactiveSession,
	UserController.getAccountSecurity,
);

app.post(
	"/me/password",
	describeRoute({
		operationId: "setOwnPassword",
		summary: "Set a password when the account does not have one",
		tags: ["Users"],
		responses: {
			200: {
				description: "Password set",
				content: { "application/json": { schema: resolver(accountMessageResponseSchema) } },
			},
		},
	}),
	interactiveSession,
	zValidator("json", setOwnPasswordRequestSchema),
	UserController.setOwnPassword,
);

app.post(
	"/me/mfa/setup",
	describeRoute({
		operationId: "setupMfa",
		summary: "Start authenticator enrollment",
		description: "Returns a one-time otpauth URL, QR image, and secret. The secret is not stored in the audit log.",
		tags: ["Users"],
		responses: {
			200: {
				description: "Enrollment started",
				content: { "application/json": { schema: resolver(mfaSetupResponseSchema) } },
			},
		},
	}),
	interactiveSession,
	UserController.setupMfa,
);

app.post(
	"/me/mfa/confirm",
	describeRoute({
		operationId: "confirmMfa",
		summary: "Confirm authenticator enrollment",
		tags: ["Users"],
		responses: {
			200: {
				description: "Authenticator enabled",
				content: { "application/json": { schema: resolver(accountMessageResponseSchema) } },
			},
		},
	}),
	interactiveSession,
	zValidator("json", confirmMfaRequestSchema),
	UserController.confirmMfa,
);

app.post(
	"/me/mfa/disable",
	describeRoute({
		operationId: "disableMfa",
		summary: "Turn off the authenticator",
		tags: ["Users"],
		responses: {
			200: {
				description: "Authenticator disabled",
				content: { "application/json": { schema: resolver(accountMessageResponseSchema) } },
			},
		},
	}),
	interactiveSession,
	zValidator("json", disableMfaRequestSchema),
	UserController.disableMfa,
);

app.get(
	"/me/passkeys",
	describeRoute({
		operationId: "listPasskeys",
		summary: "List passkeys for the current account",
		tags: ["Users"],
		responses: {
			200: {
				description: "Enrolled passkeys",
				content: { "application/json": { schema: resolver(passkeysResponseSchema) } },
			},
		},
	}),
	interactiveSession,
	UserController.listPasskeys,
);

app.post(
	"/me/passkeys/register/begin",
	describeRoute({
		operationId: "beginPasskeyRegister",
		summary: "Start passkey enrollment",
		tags: ["Users"],
		responses: {
			200: {
				description: "WebAuthn creation options",
				content: { "application/json": { schema: resolver(passkeyBeginResponseSchema) } },
			},
		},
	}),
	interactiveSession,
	UserController.beginPasskey,
);

app.post(
	"/me/passkeys/register/finish",
	describeRoute({
		operationId: "finishPasskeyRegister",
		summary: "Finish passkey enrollment",
		tags: ["Users"],
		responses: {
			201: {
				description: "Passkey enrolled",
				content: { "application/json": { schema: resolver(passkeyViewSchema) } },
			},
		},
	}),
	interactiveSession,
	zValidator("json", finishPasskeyRequestSchema),
	UserController.finishPasskey,
);

app.patch(
	"/me/passkeys/:id",
	describeRoute({
		operationId: "renamePasskey",
		summary: "Rename a passkey",
		tags: ["Users"],
		responses: {
			200: {
				description: "Passkey renamed",
				content: { "application/json": { schema: resolver(accountMessageResponseSchema) } },
			},
		},
	}),
	interactiveSession,
	zValidator("json", renamePasskeyRequestSchema),
	UserController.renamePasskey,
);

app.delete(
	"/me/passkeys/:id",
	describeRoute({
		operationId: "deletePasskey",
		summary: "Remove a passkey",
		tags: ["Users"],
		responses: {
			200: {
				description: "Passkey removed",
				content: { "application/json": { schema: resolver(accountMessageResponseSchema) } },
			},
		},
	}),
	interactiveSession,
	UserController.deletePasskey,
);

app.get(
	"/",
	describeRoute({
		operationId: "getUsers",
		summary: "Get All Users",
		description: "Retrieve all users in the organization",
		tags: ["Users"],
		responses: {
			200: {
				description: "Users retrieved successfully",
				content: {
					"application/json": {
						schema: resolver(usersResponseSchema),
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
	requirePermission("can_view", "org"),
	UserController.getUsers,
);

app.get(
	"/:id",
	describeRoute({
		operationId: "getUserById",
		summary: "Get User by ID",
		description: "Retrieve a specific user by their ID",
		tags: ["Users"],
		responses: {
			200: {
				description: "User retrieved successfully",
				content: {
					"application/json": {
						schema: resolver(userResponseSchema),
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
	requirePermission("can_view", "org"),
	UserController.getUserById,
);

app.patch(
	"/:id",
	describeRoute({
		operationId: "updateUser",
		summary: "Update User",
		description: "Update a user's profile information",
		tags: ["Users"],
		responses: {
			200: {
				description: "User updated successfully",
				content: {
					"application/json": {
						schema: resolver(userResponseSchema),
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
	zValidator("json", updateUserRequestSchema),
	async (ctx: Context, next: Next) => {
		const userId = ctx.get("user_id");
		const targetId = ctx.req.param("id");
		if (userId && targetId && userId === targetId) {
			return next();
		}
		return requirePermission("can_manage_users", "org")(ctx, next);
	},
	UserController.updateUser,
);

app.patch(
	"/role/:id",
	describeRoute({
		// Distinct from roles.updateRole (PATCH /api/role/{id}) for unique OpenAPI operationIds.
		operationId: "updateUserRole",
		summary: "Update User Role",
		description: "Update a user's role (Admin only)",
		tags: ["Users"],
		responses: {
			200: {
				description: "User role updated successfully",
				content: {
					"application/json": {
						schema: resolver(userResponseSchema),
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
	zValidator("json", updateRoleRequestSchema),
	requirePermission("can_manage_users", "org"),
	UserController.updateRole,
);

app.patch(
	"/password/:id",
	describeRoute({
		operationId: "updatePassword",
		summary: "Email a password reset",
		description: "Emails a reset link. The account owner can reset their own password. Managing another user requires can_manage_users.",
		tags: ["Users"],
		responses: {
			200: {
				description: "Password update request sent successfully",
				content: {
					"application/json": {
						schema: resolver(userResponseSchema),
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
	async (ctx: Context, next: Next) => {
		const userId = ctx.get("user_id");
		const targetId = ctx.req.param("id");
		if (userId && targetId && userId === targetId) {
			return next();
		}
		return requirePermission("can_manage_users", "org")(ctx, next);
	},
	UserController.updatePassword,
);

app.delete(
	"/:id",
	describeRoute({
		operationId: "deleteUser",
		summary: "Delete User",
		description: "Delete a user from the organization (Admin only)",
		tags: ["Users"],
		responses: {
			200: {
				description: "User deleted successfully",
				content: {
					"application/json": {
						schema: resolver(userResponseSchema),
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
	async (ctx: Context, next: Next) => {
		const userId = ctx.get("user_id");
		const targetId = ctx.req.param("id");
		if (userId && targetId && userId === targetId) {
			return next();
		}
		return requirePermission("can_manage_users", "org")(ctx, next);
	},
	UserController.deleteUser,
);

export default app;
