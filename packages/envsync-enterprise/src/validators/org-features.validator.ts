import z from "zod";

import "zod-openapi/extend";

export const orgFeatureGrantParamSchema = z
	.object({
		orgId: z.string().min(1).openapi({ example: "org_123" }),
	})
	.openapi({ ref: "OrgFeatureGrantParam" });

export const putOrgFeatureGrantRequestSchema = z
	.object({
		plan: z.enum(["developer", "plus", "enterprise"]).optional().openapi({ example: "plus" }),
		features: z.array(z.string()).optional().openapi({
			example: ["saml", "kms"],
			minItems: 0,
		}),
		overlay_features: z.array(z.string()).optional().openapi({
			example: ["change_requests", "saml"],
			minItems: 0,
		}),
		limits: z.object({
			max_projects: z.number().int().nullable().optional(),
			max_members: z.number().int().nullable().optional(),
			max_api_keys: z.number().int().nullable().optional(),
			max_webhooks: z.number().int().nullable().optional(),
			audit_retention_days: z.number().int().nullable().optional(),
			max_orgs: z.number().int().nullable().optional(),
		}).optional(),
		controls: z.object({
			agentic_vault: z.boolean().optional(),
			agent_chat: z.boolean().optional(),
			mcp_server: z.boolean().optional(),
			project_integrations: z.boolean().optional(),
		}).optional(),
		source: z.enum(["billing", "support", "seed"]).optional().openapi({ example: "billing" }),
		updated_by: z.string().min(1).optional().openapi({ example: "platform" }),
	})
	.refine(
		value =>
			value.plan !== undefined || value.features !== undefined || value.overlay_features !== undefined,
		{
			message: "plan, features, or overlay_features is required",
		},
	)
	.openapi({ ref: "PutOrgFeatureGrantRequest" });

export const orgFeatureGrantResponseSchema = z
	.object({
		org_id: z.string().openapi({ example: "org_123" }),
		unrestricted: z.boolean().openapi({ example: false }),
		plan: z.string().optional().openapi({ example: "plus" }),
		features: z.array(z.string()).openapi({ example: ["saml", "kms"] }),
		overlay_features: z.array(z.string()).openapi({ example: ["change_requests"] }),
		controls: z.object({
			agentic_vault: z.boolean(),
			agent_chat: z.boolean(),
			mcp_server: z.boolean(),
			project_integrations: z.boolean(),
		}),
		limits: z.record(z.string(), z.union([z.number(), z.boolean(), z.null()])),
		source: z.string().nullable().openapi({ example: "billing" }),
		updated_by: z.string().nullable().openapi({ example: null }),
		created_at: z.string().nullable().openapi({ example: "2026-09-13T00:00:00.000Z" }),
		updated_at: z.string().nullable().openapi({ example: "2026-09-13T00:00:00.000Z" }),
	})
	.openapi({ ref: "OrgFeatureGrantResponse" });
