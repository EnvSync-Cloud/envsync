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
		catalog_id: z.string().min(1).max(80).optional().openapi({ example: "firecrawl" }),
		catalog_version: z.string().min(1).max(40).optional(),
		name: z.string().min(1).max(80).optional().openapi({ example: "Firecrawl" }),
		kind: z.enum(["api_key", "header", "oauth", "mcp"]).optional().openapi({ example: "header" }),
		host: z.string().min(1).max(253).optional().openapi({ example: "api.firecrawl.dev" }),
		header_name: z.string().max(80).optional(),
		header_prefix: z.string().max(40).optional(),
		query_param: z.string().max(80).optional(),
		env_name: z.string().max(80).optional(),
		path_prefix: z.string().max(200).optional(),
		mcp_url: z.string().max(500).optional().openapi({ example: "https://mcp.linear.app/mcp" }),
		mcp_transport: z.enum(["streamable-http", "sse"]).optional(),
		static_headers: z.record(z.string().max(80), z.string().max(200)).optional(),
		secret_headers: z
			.array(z.object({ name: z.string().min(1).max(80), prefix: z.string().max(40).optional() }))
			.max(8)
			.optional(),
		user_fields: z.record(z.string().max(80), z.string().max(80)).optional(),
		secret: z.string().optional(),
		oauth_client_secret: z.string().optional(),
		oauth_authorize_url: z.string().max(500).optional(),
		oauth_token_url: z.string().max(500).optional(),
		oauth_scopes: z.string().max(2000).optional(),
		oauth_client_id: z.string().max(200).optional(),
		logo_url: z.string().max(500).nullable().optional().openapi({
			example: "/logos/connectors/github.svg",
			description: "https URL or bundled /logos/connectors/<slug>.svg path. Empty string clears a custom logo.",
		}),
	})
	.superRefine((value, ctx) => {
		if (value.catalog_id) return;
		if (!value.name) {
			ctx.addIssue({ code: "custom", path: ["name"], message: "Name is required." });
		}
		if (!value.kind) {
			ctx.addIssue({ code: "custom", path: ["kind"], message: "Kind is required." });
		}
		if (value.kind === "mcp") {
			if (!value.mcp_url) {
				ctx.addIssue({ code: "custom", path: ["mcp_url"], message: "An MCP URL is required." });
			}
		} else if (!value.host) {
			ctx.addIssue({ code: "custom", path: ["host"], message: "Host is required." });
		}
	})
	.openapi({ ref: "AddAccessGroupIntegrationRequest" });

export const updateAccessGroupIntegrationRequestSchema = z
	.object({
		logo_url: z.string().max(500).nullable().optional().openapi({
			example: "https://example.com/logo.svg",
			description: "https URL or bundled /logos/connectors/<slug>.svg path. Empty string clears a custom logo.",
		}),
	})
	.openapi({ ref: "UpdateAccessGroupIntegrationRequest" });

export const connectorCatalogEntrySchema = z
	.object({
		id: z.string(),
		name: z.string(),
		kind: z.enum(["api", "mcp"]),
		category: z.string(),
		host: z.string().nullable(),
		endpoint: z.string().nullable(),
		mcp_transport: z.enum(["streamable-http", "sse"]).nullable(),
		auth_scheme: z.enum(["bearer", "header", "query", "none", "oauth"]),
		header_name: z.string().nullable(),
		header_prefix: z.string().nullable(),
		query_param: z.string().nullable(),
		env_name: z.string().nullable(),
		static_headers: z.record(z.string()),
		secret_headers: z.array(z.object({ name: z.string(), prefix: z.string() })),
		user_fields: z.array(z.object({
			id: z.string(),
			label: z.string(),
			required: z.boolean(),
			placeholder: z.string().optional(),
		})),
		logo_url: z.string().nullable(),
		tags: z.array(z.string()),
		oauth_requires_client: z.boolean(),
	})
	.openapi({ ref: "ConnectorCatalogEntry" });

export const connectorCatalogSchema = z
	.object({
		catalog_id: z.string(),
		version: z.string(),
		connectors: z.array(connectorCatalogEntrySchema),
	})
	.openapi({ ref: "ConnectorCatalog" });

export const accessGroupIntegrationSchema = z
	.object({
		id: z.string(),
		name: z.string(),
		kind: z.enum(["api_key", "header", "oauth", "mcp"]),
		host: z.string(),
		header_name: z.string().nullable(),
		header_prefix: z.string().nullable(),
		query_param: z.string().nullable(),
		env_name: z.string().nullable(),
		path_prefix: z.string().nullable(),
		mcp_url: z.string().nullable().optional(),
		mcp_transport: z.enum(["streamable-http", "sse"]).nullable().optional(),
		catalog_id: z.string().nullable().optional(),
		catalog_version: z.string().nullable().optional(),
		logo_url: z.string().nullable().optional(),
		status: z.string(),
		credential_hint: z.string().nullable().optional(),
	})
	.openapi({ ref: "AccessGroupIntegration" });

export const oauthStartQuerySchema = z
	.object({
		redirect_uri: z.string().max(500).optional().openapi({
			example: "http://127.0.0.1:18765/callback",
			description: "CLI loopback or dashboard OAuth callback. Required for DCR providers.",
		}),
	})
	.openapi({ ref: "OAuthStartQuery" });

export const oauthCallbackRequestSchema = z
	.object({
		code: z.string().min(1).max(8000).openapi({ example: "auth-code" }),
		redirect_uri: z.string().max(500).optional(),
		state: z.string().min(1).max(200).openapi({ example: "state-id" }),
	})
	.openapi({ ref: "OAuthCallbackRequest" });

export const completeCliMachineVaultStepUpRequestSchema = z
	.object({
		state: z.string().min(1).max(200).openapi({ example: "state-id" }),
		device_code: z.string().min(1).max(2048),
		access_token: z.string().min(1).openapi({ description: "Step-up access token bound to the CLI DPoP key." }),
	})
	.openapi({ ref: "CompleteCliMachineVaultStepUpRequest" });

export const exchangeMachineVaultStepUpRequestSchema = z
	.object({
		code: z.string().max(2048).openapi({ example: "auth-code" }),
		state: z.string().max(200).openapi({ example: "state-id" }),
		dpop_proof: z.string().optional(),
	})
	.openapi({ ref: "ExchangeMachineVaultStepUpRequest" });

export const beginMachineVaultStepUpRequestSchema = z
	.object({
		return_path: z.string().optional().openapi({
			example: "/org/agent-vault",
			description:
				"Same-origin path to return to after step-up. Missing or unsafe values fall back to Agent Access.",
		}),
	})
	.openapi({ ref: "BeginMachineVaultStepUpRequest" });

export const beginMachineVaultStepUpResponseSchema = z
	.object({
		authorize_url: z.string().openapi({ example: "https://auth.example.com/realms/envsync/protocol/openid-connect/auth" }),
		state: z.string().openapi({ example: "su_state" }),
		return_path: z.string().openapi({ example: "/org/agent-vault" }),
	})
	.openapi({ ref: "BeginMachineVaultStepUpResponse" });

export const accessGroupOAuthStartResponseSchema = z
	.object({
		integration_id: z.string(),
		status: z.literal("pending_auth"),
		authorize_url: z.string(),
		state: z.string(),
	})
	.openapi({ ref: "AccessGroupOAuthStartResponse" });

export const accessGroupOAuthCallbackResponseSchema = z
	.object({
		integration_id: z.string(),
		status: z.literal("active"),
	})
	.openapi({ ref: "AccessGroupOAuthCallbackResponse" });

export const machineVaultStepUpCompleteResponseSchema = z
	.object({
		elevated_until: z.string().openapi({ example: "2026-01-01T00:05:00.000Z" }),
	})
	.openapi({ ref: "MachineVaultStepUpCompleteResponse" });
