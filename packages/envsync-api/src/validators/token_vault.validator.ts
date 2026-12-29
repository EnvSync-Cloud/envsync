import z from "zod";
import "zod-openapi/extend";

import { accessGroupIntegrationSchema } from "./agent_vault.validator";

export const tokenVaultFlagsSchema = z
	.object({
		process_enabled: z.boolean(),
		org_enabled: z.boolean(),
		enabled: z.boolean(),
		auto_approve_non_protected: z.boolean(),
		protected_requires_approval: z.literal(true),
	})
	.openapi({ ref: "TokenVaultFlags" });

export const setTokenVaultEnabledRequestSchema = z
	.object({
		enabled: z.boolean().optional().openapi({ example: true }),
		auto_approve_non_protected: z.boolean().optional().openapi({ example: true }),
		protected_requires_approval: z
			.boolean()
			.optional()
			.openapi({
				example: true,
				description: "Locked to true. Sending false is rejected with TOKEN_VAULT_PROTECTED_APPROVAL_LOCKED.",
			}),
	})
	.openapi({ ref: "SetTokenVaultEnabledRequest" });

export const createTokenVaultAttachmentRequestSchema = z
	.object({
		app_id: z.string().min(1).openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
		env_type_id: z.string().nullable().optional(),
		path_prefix: z.string().nullable().optional(),
	})
	.openapi({ ref: "CreateTokenVaultAttachmentRequest" });

export const tokenVaultAttachmentSchema = z
	.object({
		id: z.string(),
		app_id: z.string(),
		env_type_id: z.string().nullable(),
		path_prefix: z.string().nullable(),
	})
	.openapi({ ref: "TokenVaultAttachment" });

export const storeTokenVaultCollectionRequestSchema = z
	.object({
		value: z.string().min(1).openapi({ description: "Collected secret value. Never returned." }),
	})
	.openapi({ ref: "StoreTokenVaultCollectionRequest" });

export const storeTokenVaultSessionRequestSchema = z
	.object({
		name: z.string().min(1).openapi({ example: "session-token" }),
		session_id: z.string().min(1),
		value: z.string().min(1).openapi({ description: "Session secret value. Never returned." }),
	})
	.openapi({ ref: "StoreTokenVaultSessionRequest" });

export const tokenVaultPublicItemSchema = z
	.object({
		reference: z.string(),
		name: z.string(),
		kind: z.enum(["standing", "session", "llm_request"]),
		status: z.enum(["active", "pending_collection"]),
		stub: z.string(),
	})
	.openapi({ ref: "TokenVaultPublicItem" });

export const tokenVaultRequestViewSchema = z
	.object({
		reference: z.string(),
		name: z.string(),
		secret_name: z.string(),
		agent_label: z.string(),
		app_id: z.string().nullable(),
		app_name: z.string(),
		env_type_id: z.string().nullable(),
		environment_type: z.string(),
		protected: z.boolean().nullable(),
		session_id: z.string(),
		status: z.enum(["active", "pending_collection"]),
		kind: z.enum(["standing", "session", "llm_request"]),
		stub: z.string(),
	})
	.openapi({ ref: "TokenVaultRequestView" });

export const listTokenVaultRequestsResponseSchema = z
	.object({
		items: z.array(tokenVaultRequestViewSchema),
	})
	.openapi({ ref: "ListTokenVaultRequestsResponse" });

export const accessGroupSchema = z
	.object({
		id: z.string(),
		name: z.string(),
		step_up_required: z.boolean(),
		app_id: z.string().nullable(),
		env_type_id: z.string().nullable(),
		integrations: z.array(accessGroupIntegrationSchema),
	})
	.openapi({ ref: "TokenVaultAccessGroup" });

export const listTokenVaultAccessResponseSchema = z
	.object({
		access_trees: z.array(accessGroupSchema),
	})
	.openapi({ ref: "ListTokenVaultAccessResponse" });

export const listTokenVaultAccessQuerySchema = z
	.object({
		q: z.string().optional().openapi({ description: "Optional name or connector search." }),
	})
	.openapi({ ref: "ListTokenVaultAccessQuery" });

export const injectTokenVaultAccessRequestSchema = z
	.object({
		host: z.string().min(1).max(253).openapi({ example: "api.example.com" }),
		path: z.string().optional().openapi({ example: "/v1/token" }),
		query: z.record(z.string()).optional(),
		project_id: z.string().optional().openapi({
			description: "Optional machine-identity project claim. Ignored for human callers.",
		}),
		env_id: z.string().optional().openapi({
			description: "Optional machine-identity environment claim. Ignored for human callers.",
		}),
	})
	.openapi({ ref: "InjectTokenVaultAccessRequest" });

export const injectTokenVaultAccessResponseSchema = z
	.object({
		matched: z.boolean(),
		mitm: z.boolean(),
		headers: z.record(z.string()),
		query: z.record(z.string()),
	})
	.openapi({ ref: "InjectTokenVaultAccessResponse" });

export const resolveTokenVaultAccessEnvResponseSchema = z
	.object({
		env: z.record(z.string()),
		mcp: z.array(
			z.object({
				id: z.string(),
				name: z.string(),
				url: z.string(),
				transport: z.string(),
				headers: z.record(z.string()),
				query: z.record(z.string()),
				injected_query_keys: z.array(z.string()),
			}),
		),
	})
	.openapi({ ref: "ResolveTokenVaultAccessEnvResponse" });

export const deleteTokenVaultAccessIntegrationResponseSchema = z
	.object({
		removed: z.literal(true),
	})
	.openapi({ ref: "DeleteTokenVaultAccessIntegrationResponse" });
