import z from "zod";
import "zod-openapi/extend";

export const openBrokerSessionRequestSchema = z
	.object({
		access: z.string().min(1).max(80).openapi({ example: "research-tooling" }),
	})
	.openapi({ ref: "OpenBrokerSessionRequest" });

export const createMachineIdentityRequestSchema = z
	.object({
		name: z.string().min(1).max(200).openapi({ example: "ci-deploy" }),
		kind: z.enum(["agent", "ci"]).openapi({ example: "ci" }),
		device_key: z
			.string()
			.min(1)
			.openapi({
				example: "MCowBQYDK2VwAyEAGheF0z9DGhGF0z9DGhGF0z9DGhGF0z9DGhGF0z9DGhE=",
				description: "Device public key (SPKI base64 or PEM). Private keys are rejected.",
			}),
		lifetime_seconds: z
			.number()
			.int()
			.min(60)
			.max(3600)
			.optional()
			.openapi({ example: 900, description: "Default 900s. Values above 3600 are clamped to 3600." }),
	})
	.openapi({ ref: "CreateMachineIdentityRequest" });

export const machineIdentityPolicyRequestSchema = z
	.object({
		project_id: z
			.string()
			.min(1)
			.refine(value => value.trim() !== "*", { message: "project_id must be an application id." })
			.openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
		env_id: z.string().min(1).default("*").openapi({ example: "*", description: "Environment id or '*' for any." }),
		path_prefix: z.string().min(1).default("/").openapi({ example: "/db", description: "Path prefix; matched on segment boundaries only." }),
		action: z.enum(["read", "inject"]).openapi({ example: "inject" }),
	})
	.openapi({ ref: "MachineIdentityPolicyRequest" });

export const machineAuditQuerySchema = z
	.object({
		identity_id: z.string().optional(),
		action: z.string().optional(),
		decision: z.enum(["allow", "deny"]).optional(),
		from: z.string().optional(),
		to: z.string().optional(),
	})
	.openapi({ ref: "MachineAuditQuery" });

const optionalStampId = z.union([z.string().max(80), z.null()]).optional();

export const createAccessGroupRequestSchema = z
	.object({
		name: z
			.string()
			.min(1)
			.max(80)
			.refine(value => {
				const trimmed = value.trim();
				return trimmed !== "." && trimmed !== "..";
			}, { message: "Access group name is reserved." })
			.openapi({ example: "Research Group" }),
		step_up_required: z.boolean().optional().openapi({ example: false }),
		app_id: optionalStampId.openapi({ example: null, description: "Optional same-org project id." }),
		env_type_id: optionalStampId.openapi({ example: null, description: "Optional environment id. Requires app_id." }),
	})
	.openapi({ ref: "CreateAccessGroupRequest" });

export const updateAccessGroupRequestSchema = z
	.object({
		name: z.string().min(1).max(80).optional(),
		step_up_required: z.boolean().optional(),
		app_id: optionalStampId,
		env_type_id: optionalStampId,
	})
	.openapi({ ref: "UpdateAccessGroupRequest" });

export const deleteAccessGroupQuerySchema = z
	.object({
		id: z
			.string()
			.trim()
			.max(80)
			.optional()
			.openapi({
				description: "Confirmed Access Group id. When set, delete is refused if the name now points at a different row.",
			}),
	})
	.openapi({ ref: "DeleteAccessGroupQuery" });

export const addAccessGroupIntegrationRequestSchema = z
	.object({
		name: z.string().min(1).max(80).openapi({ example: "Firecrawl" }),
		kind: z.enum(["api_key", "header", "oauth"]).openapi({ example: "header" }),
		host: z.string().min(1).max(253).openapi({ example: "api.firecrawl.dev" }),
		header_name: z.string().max(80).optional(),
		header_prefix: z.string().max(40).optional(),
		query_param: z.string().max(80).optional(),
		env_name: z.string().max(80).optional(),
		path_prefix: z.string().max(200).optional(),
		secret: z.string().optional(),
		oauth_client_secret: z.string().optional(),
		oauth_authorize_url: z.string().max(500).optional(),
		oauth_token_url: z.string().max(500).optional(),
		oauth_scopes: z.string().max(500).optional(),
		oauth_client_id: z.string().max(200).optional(),
	})
	.openapi({ ref: "AddAccessGroupIntegrationRequest" });
