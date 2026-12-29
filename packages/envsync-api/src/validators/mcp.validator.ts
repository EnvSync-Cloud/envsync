import z from "zod";
import "zod-openapi/extend";

export const mcpAgentAccessItemSchema = z
	.object({
		id: z.string().openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
		client_id: z.string().openapi({ example: "agent_abc" }),
		client_name: z.string().openapi({ example: "Research agent" }),
		approval_status: z.enum(["pending", "approved", "revoked"]),
		kind: z.literal("agent_access"),
		status: z.enum(["pending", "active", "revoked"]),
		source: z.enum(["atrium_oauth", "dcr"]),
		atrium_client_id: z.string().nullable(),
		logo_uri: z.string().nullable(),
		client_uri: z.string().nullable(),
		is_cimd: z.boolean(),
	})
	.openapi({ ref: "McpAgentAccessItem" });

export const listMcpAgentAccessResponseSchema = z
	.object({
		queue: z.literal("agent_access"),
		items: z.array(mcpAgentAccessItemSchema),
	})
	.openapi({ ref: "ListMcpAgentAccessResponse" });

export const mcpAgentAccessMutationResponseSchema = z
	.object({
		id: z.string(),
		approval_status: z.enum(["pending", "approved", "revoked"]),
		kind: z.literal("agent_access"),
	})
	.openapi({ ref: "McpAgentAccessMutationResponse" });

export const mcpAgentDcrResponseSchema = z
	.object({
		agent_dcr_registration: z.boolean().openapi({ example: true }),
	})
	.openapi({ ref: "McpAgentDcrResponse" });

export const updateMcpAgentDcrRequestSchema = z
	.object({
		enabled: z.boolean().optional().openapi({ example: true }),
		agent_dcr_registration: z.boolean().optional().openapi({ example: true }),
	})
	.refine(
		value => typeof value.enabled === "boolean" || typeof value.agent_dcr_registration === "boolean",
		{ message: "enabled is required" },
	)
	.openapi({ ref: "UpdateMcpAgentDcrRequest" });

export const mcpChangeRequestItemSchema = z
	.object({
		id: z.string(),
		app_id: z.string(),
		env_type_id: z.string(),
		key: z.string(),
		operation: z.string(),
		status: z.string(),
		agent_client_id: z.string().nullable(),
		created_at: z.union([z.string(), z.date()]),
	})
	.openapi({ ref: "McpChangeRequestItem" });

export const listMcpChangeRequestsResponseSchema = z
	.object({
		items: z.array(mcpChangeRequestItemSchema),
	})
	.openapi({ ref: "ListMcpChangeRequestsResponse" });

export const approveMcpChangeRequestSchema = z
	.object({
		value: z.string().optional().openapi({
			description: "Proposed secret value. Required when the change has no stored proposal.",
		}),
	})
	.openapi({ ref: "ApproveMcpChangeRequest" });

export const approveMcpChangeResponseSchema = z
	.object({
		id: z.string(),
		status: z.string(),
		reference: z.string().openapi({ example: "change-request://550e8400-e29b-41d4-a716-446655440000" }),
	})
	.openapi({ ref: "ApproveMcpChangeResponse" });

export const mcpOauthRegisterResponseSchema = z
	.object({
		id: z.string(),
		client_id: z.string(),
		client_secret: z.string(),
		client_name: z.string(),
		approval_status: z.string(),
		consent_required: z.literal(true),
	})
	.openapi({ ref: "McpOauthRegisterResponse" });

export const mcpOauthTokenResponseSchema = z
	.object({
		access_token: z.string(),
		token_type: z.string(),
	})
	.openapi({ ref: "McpOauthTokenResponse" });

export const mcpOauthExecuteResponseSchema = z
	.object({
		allowed: z.literal(true),
		grants: z.array(z.string()),
	})
	.openapi({ ref: "McpOauthExecuteResponse" });

export const mcpOauthClientResponseSchema = z
	.object({
		client_id: z.string(),
		grants: z.array(z.string()),
	})
	.openapi({ ref: "McpOauthClientResponse" });
