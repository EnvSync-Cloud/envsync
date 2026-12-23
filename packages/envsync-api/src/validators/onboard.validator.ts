import z from "zod";

import "zod-openapi/extend";

const generatedCertificateBundleSchema = z.object({
	root_ca_pem: z.string().openapi({ example: "-----BEGIN CERTIFICATE-----..." }),
	member_cert_pem: z.string().openapi({ example: "-----BEGIN CERTIFICATE-----..." }),
	member_key_pem: z.string().openapi({ example: "-----BEGIN PRIVATE KEY-----..." }), // gitleaks:allow
	member_certificate_id: z.string().openapi({ example: "CERT_ID" }),
	member_serial_hex: z.string().openapi({ example: "01AB" }),
	is_system_generated: z.boolean().openapi({ example: true }),
});

const mcpSchema = z.object({
	url: z.string().openapi({ example: "https://mcp.envsync.cloud" }),
	transport: z.literal("streamable-http"),
	auth: z.enum(["pending_oauth", "oauth_browser"]),
});

export const createOnboardSessionRequestBodySchema = z
	.object({
		email: z.string().email().optional().openapi({ example: "dev@example.com" }),
		client: z.enum(["cli"]).optional().openapi({ example: "cli" }),
		device_label: z.string().max(80).optional().openapi({ example: "envsync-cli on macos" }),
	})
	.openapi({ ref: "CreateOnboardSessionRequest" });

export const createOnboardSessionResponseSchema = z
	.object({
		session_id: z.string().openapi({ example: "ob_…" }),
		poll_secret: z.string(),
		user_code: z.string().openapi({ example: "WDJB-MJHT" }),
		browser_url: z.string(),
		poll_url: z.string(),
		status_url: z.string(),
		expires_in: z.number().openapi({ example: 900 }),
		interval: z.number().openapi({ example: 2 }),
		cli_login: z.object({
			device_code: z.string(),
			user_code: z.string(),
			verification_uri_complete: z.string(),
			expires_in: z.number(),
			interval: z.number(),
			client_id: z.string(),
			token_url: z.string(),
		}),
	})
	.openapi({ ref: "CreateOnboardSessionResponse" });

export const publicOnboardStatusSchema = z
	.enum([
		"pending_email",
		"pending_org",
		"pending_web_session",
		"pending_cli",
		"completed",
		"expired",
		"denied",
	])
	.openapi({ example: "pending_email" });

export const getOnboardSessionResponseSchema = z
	.object({
		status: z.string(),
		user_code: z.string(),
		expires_in: z.number(),
		interval: z.number(),
		org_id: z.string().nullable().optional(),
		org_name: z.string().nullable(),
		email: z.string().nullable().optional(),
		mcp: mcpSchema,
	})
	.openapi({ ref: "GetOnboardSessionResponse" });

export const getOnboardSessionStatusResponseSchema = z
	.object({
		status: publicOnboardStatusSchema,
		user_code: z.string(),
		expires_in: z.number(),
		org_id: z.string().nullable(),
		org_name: z.string().nullable(),
		email: z.string().nullable(),
	})
	.openapi({ ref: "GetOnboardSessionStatusResponse" });

export const bindOnboardBrowserResponseSchema = z
	.object({
		status: z.string(),
		browser_nonce: z.string().optional(),
		user_code: z.string(),
	})
	.openapi({ ref: "BindOnboardBrowserResponse" });

export const submitOnboardEmailRequestBodySchema = z
	.object({
		email: z.string().email().openapi({ example: "dev@example.com" }),
	})
	.openapi({ ref: "SubmitOnboardEmailRequest" });

export const submitOnboardEmailResponseSchema = z
	.object({
		message: z.string(),
	})
	.openapi({ ref: "SubmitOnboardEmailResponse" });

export const verifyOnboardOtpRequestBodySchema = z
	.object({
		code: z.string().regex(/^\d{6}$/).openapi({ example: "123456" }),
	})
	.openapi({ ref: "VerifyOnboardOtpRequest" });

export const verifyOnboardOtpResponseSchema = z
	.object({
		status: z.string(),
		account: z.enum(["new", "existing"]),
		user_code: z.string(),
		complete_url: z.string().nullable(),
	})
	.openapi({ ref: "VerifyOnboardOtpResponse" });

export const createOnboardOrgRequestBodySchema = z
	.object({
		name: z.string().min(1).max(120).openapi({ example: "Acme" }),
		full_name: z.string().min(1).max(200).openapi({ example: "Ada Lovelace" }),
		size: z.string().max(80).optional().openapi({ example: "1-10 employees" }),
		website: z
			.string()
			.max(200)
			.optional()
			.refine(value => {
				if (!value) return true;
				try {
					const parsed = new URL(value);
					return parsed.protocol === "http:" || parsed.protocol === "https:";
				} catch {
					return false;
				}
			}, "Website must be an http(s) URL"),
	})
	.openapi({ ref: "CreateOnboardOrgRequest" });

export const createOnboardOrgResponseSchema = z
	.object({
		status: z.string(),
		org_name: z.string(),
		complete_url: z.string(),
		generated_certificate_bundle: generatedCertificateBundleSchema.nullable(),
	})
	.openapi({ ref: "CreateOnboardOrgResponse" });

export const createOnboardWebSessionRequestBodySchema = z
	.object({
		device_label: z.string().max(80).optional(),
	})
	.openapi({ ref: "CreateOnboardWebSessionRequest" });

export const createOnboardWebSessionResponseSchema = z
	.object({
		access_token: z.string(),
		expires_in: z.number().optional(),
		token_type: z.string(),
		status: z.string(),
	})
	.openapi({ ref: "CreateOnboardWebSessionResponse" });

export const onboardStatusResponseSchema = z
	.object({
		status: z.string(),
	})
	.openapi({ ref: "OnboardStatusResponse" });
