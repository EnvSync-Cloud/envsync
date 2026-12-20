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
