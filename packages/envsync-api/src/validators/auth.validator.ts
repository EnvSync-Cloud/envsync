import z from "zod";
import "zod-openapi/extend";
import { roleResponseSchema } from "./role.validator";

export const membershipSummarySchema = z.object({
	user_id: z.string().openapi({ example: "user_123" }),
	org_id: z.string().openapi({ example: "org_123" }),
	org_name: z.string().openapi({ example: "My Organization" }),
	org_slug: z.string().openapi({ example: "my-organization" }),
	role_id: z.string().openapi({ example: "role_123" }),
	role_name: z.string().openapi({ example: "Org Admin" }),
	is_admin: z.boolean().openapi({ example: true }),
	is_master: z.boolean().openapi({ example: true }),
	is_active: z.boolean().openapi({ example: true }),
	is_current: z.boolean().openapi({ example: true }),
});

export const switchOrgRequestSchema = z.object({
	org_id: z.string().openapi({ example: "org_123" }),
});

export const createOrganizationRequestSchema = z.object({
	name: z
		.string()
		.trim()
		.min(1, "Organization name is required")
		.max(120, "Organization name must be 120 characters or fewer")
		.openapi({ example: "Acme Platform" }),
});

export const whoAmIResponseSchema = z
	.object({
		user: z.object({
			id: z.string().openapi({ example: "user_123" }),
			email: z.string().openapi({ example: "user@example.com" }),
			full_name: z.string().openapi({ example: "John Doe" }),
			org_id: z.string().openapi({ example: "org_123" }),
			role_id: z.string().openapi({ example: "role_123" }),
			profile_picture_url: z
				.string()
				.nullable()
				.openapi({ example: "https://example.com/avatar.jpg" }),
			is_active: z.boolean().openapi({ example: true }),
			created_at: z.string().openapi({ example: "2023-01-01T00:00:00Z" }),
			updated_at: z.string().openapi({ example: "2023-01-01T00:00:00Z" }),
		}),
		org: z.object({
			id: z.string().openapi({ example: "org_123" }),
			name: z.string().openapi({ example: "My Organization" }),
			logo_url: z.string().nullable().openapi({ example: "https://example.com/logo.png" }),
			slug: z.string().openapi({ example: "my-organization" }),
			size: z.string().nullable().openapi({ example: "small" }),
			website: z.string().nullable().openapi({ example: "https://example.com" }),
			metadata: z.record(z.any()).openapi({ example: { industry: "technology" } }),
			created_at: z.string().openapi({ example: "2023-01-01T00:00:00Z" }),
			updated_at: z.string().openapi({ example: "2023-01-01T00:00:00Z" }),
		}),
		role: roleResponseSchema,
		memberships: z.array(membershipSummarySchema),
		active_membership_user_id: z.string().openapi({ example: "user_123" }),
		features: z.array(z.string()).openapi({ example: ["saml", "kms"] }),
		install_features: z.array(z.string()).openapi({
			example: [
				"management",
				"oidc",
				"saml",
				"rotation",
				"dynamic_secrets",
				"log_forwarding",
				"integrations",
				"multi_org",
				"kms",
			],
		}),
		plan: z.string().optional().openapi({ example: "developer" }),
		plan_limits: z.record(z.any()).optional(),
		plan_usage: z.record(z.number()).nullable().optional(),
		feature_overrides: z
			.array(z.string())
			.optional()
			.openapi({ example: ["change_requests"] }),
		auth_type: z
			.enum(["jwt", "saml", "oidc", "api_key", "service_token"])
			.openapi({ example: "jwt" }),
	})
	.openapi({ ref: "WhoAmIResponse" });

export const sessionDeviceSchema = z
	.object({
		id: z.string().openapi({ example: "6d9f0b1e-1c2a-4d3e-9f00-a1b2c3d4e5f6" }),
		label: z.string().openapi({ example: "Chrome on macOS" }),
		client_id: z.string().openapi({ example: "envsync-web" }),
		created_at: z.string().openapi({ example: "2026-01-01T00:00:00.000Z" }),
		last_used_at: z.string().openapi({ example: "2026-01-01T00:00:00.000Z" }),
		current: z.boolean().openapi({ example: true }),
		approval_status: z.enum(["active", "pending"]).optional().openapi({ example: "active" }),
	})
	.openapi({ ref: "SessionDevice" });

export const sessionDeviceListSchema = z
	.object({
		devices: z.array(sessionDeviceSchema),
		device_approval: z.boolean().optional().openapi({ example: false }),
	})
	.openapi({ ref: "SessionDeviceList" });

export const approveSessionDeviceResponseSchema = z
	.object({
		id: z.string().openapi({ example: "6d9f0b1e-1c2a-4d3e-9f00-a1b2c3d4e5f6" }),
		approval_status: z.literal("active").openapi({ example: "active" }),
	})
	.openapi({ ref: "ApproveSessionDeviceResponse" });

export const revokeSessionDeviceResponseSchema = z
	.object({
		id: z.string().openapi({ example: "6d9f0b1e-1c2a-4d3e-9f00-a1b2c3d4e5f6" }),
		current: z.boolean().openapi({ example: true }),
	})
	.openapi({ ref: "RevokeSessionDeviceResponse" });

export const logoutCliRequestSchema = z
	.object({
		refresh_token: z
			.string()
			.min(1)
			.optional()
			.openapi({ description: "Directory refresh token to revoke. Access token is taken from Authorization." }),
	})
	.openapi({ ref: "LogoutCliRequest" });

export const logoutCliResponseSchema = z
	.object({
		revoked: z.boolean().openapi({ example: true }),
		directory_revoked: z.boolean().openapi({ example: true }),
		device_revoked: z.boolean().openapi({ example: true }),
	})
	.openapi({ ref: "LogoutCliResponse" });
