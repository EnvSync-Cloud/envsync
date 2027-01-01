import z from "zod";
import "zod-openapi/extend";

export const loginUrlResponseSchema = z
	.object({
		message: z.string().openapi({ example: "Login created successfully." }),
		loginUrl: z.string().url().openapi({
			example:
				"https://auth.example.com/realms/envsync/protocol/openid-connect/auth?response_type=code",
		}),
	})
	.openapi({ ref: "LoginUrlResponse" });

export const logoutUrlResponseSchema = z
	.object({
		message: z.string().openapi({ example: "Web logout prepared successfully." }),
		logoutUrl: z.string().url().openapi({
			example:
				"https://auth.example.com/realms/envsync/protocol/openid-connect/logout?client_id=envsync-web",
		}),
	})
	.openapi({ ref: "LogoutUrlResponse" });

export const cliLoginResponseSchema = z
	.object({
		message: z.string().openapi({ example: "CLI login created successfully." }),
		verification_uri_complete: z.string().url().openapi({
			example: "https://auth.example.com/realms/envsync/protocol/openid-connect/auth/device",
		}),
		user_code: z.string().openapi({ example: "abc123" }),
		device_code: z.string().openapi({ example: "def456" }),
		expires_in: z.number().openapi({ example: 300 }),
		client_id: z.string().openapi({ example: "envsync-cli" }),
		token_url: z.string().url().openapi({
			example: "https://auth.example.com/realms/envsync/protocol/openid-connect/token",
		}),
		interval: z.number().openapi({ example: 5 }),
	})
	.openapi({ ref: "CliLoginResponse" });

export const cliSessionResponseSchema = z
	.object({
		registered: z.literal(true),
		pending: z.boolean().optional().openapi({ example: false }),
	})
	.openapi({ ref: "CliSessionResponse" });

export const webSessionResponseSchema = z
	.object({
		message: z.string().optional().openapi({ example: "Web login completed." }),
		access_token: z.string().openapi({ example: "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9..." }),
		expires_in: z.number().optional().openapi({ example: 3600 }),
		token_type: z.string().optional().openapi({ example: "DPoP" }),
	})
	.openapi({ ref: "WebSessionResponse" });

const RESET_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESET_TOKEN = /^[A-Za-z0-9_-]{16,512}$/;

export const requestPasswordResetSchema = z
	.object({
		email: z
			.string()
			.trim()
			.max(320)
			.regex(RESET_EMAIL)
			.openapi({ example: "ada@example.com" }),
	})
	.openapi({ ref: "RequestPasswordResetRequest" });

export const completePasswordResetSchema = z
	.object({
		token: z
			.string()
			.trim()
			.regex(RESET_TOKEN)
			.openapi({ example: "example-reset-token" }),
		password: z.string().min(1).max(256).openapi({ example: "correct-horse-1" }),
	})
	.openapi({ ref: "CompletePasswordResetRequest" });

export const refreshWebSessionRequestSchema = z
	.object({
		device_label: z.string().optional().openapi({
			example: "Browser",
			description: "Optional device label stored on the session device row.",
		}),
	})
	.openapi({ ref: "RefreshWebSessionRequest" });

export const callbackResponseSchema = z
	.object({
		message: z.string().openapi({ example: "Login callback successful." }),
		tokenData: z
			.object({
				access_token: z.string().openapi({ example: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..." }),
				id_token: z.string().openapi({ example: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..." }),
				scope: z.string().openapi({ example: "openid profile email" }),
				expires_in: z.number().openapi({ example: 86400 }),
				token_type: z.string().openapi({ example: "Bearer" }),
			})
			.optional(),
	})
	.openapi({ ref: "CallbackResponse" });
