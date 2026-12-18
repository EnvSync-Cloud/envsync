import { enterpriseRouter } from "./router";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";

import { EnterpriseController } from "../controllers/enterprise.controller";
import { authMiddleware } from "envsync-api/ports/middlewares";
import { cliMiddleware } from "envsync-api/ports/middlewares";
import { enterpriseGuard } from "envsync-api/ports/middlewares";
import { orgFeatureGuard } from "envsync-api/ports/middlewares";
import { flagGuard } from "envsync-api/ports/middlewares";
import { requirePermission } from "envsync-api/ports/middlewares";
import { errorResponseSchema } from "envsync-api/ports/validators-common";
import {
	createEnvTypeMappingRequestSchema,
	createIntegrationBindingRequestSchema,
	createManualSyncRunRequestSchema,
	createOrgSecretRequestSchema,
	createProviderConnectionRequestSchema,
	enterpriseProvidersResponseSchema,
	envTypeMappingSchema,
	envTypeMappingsResponseSchema,
	integrationBindingSchema,
	integrationBindingsResponseSchema,
	orgSecretModelResponseSchema,
	orgSecretSchema,
	orgSecretsResponseSchema,
	providerConnectionSchema,
	providerConnectionsResponseSchema,
	syncAuditEventsResponseSchema,
	syncRunSchema,
	syncRunsResponseSchema,
	commitOrgSecretRequestSchema,
	commitOrgSecretResponseSchema,
	orgSecretEditConflictResponseSchema,
	orgSecretHistoryRollbackParamSchema,
	orgSecretParamSchema,
	previewOrgSecretRequestSchema,
	previewOrgSecretResponseSchema,
	updateEnvTypeMappingRequestSchema,
	updateIntegrationBindingRequestSchema,
	updateOrgSecretRequestSchema,
	updateProviderConnectionRequestSchema,
} from "../validators/enterprise.validator";
import {
	kmsHistoryConflictResponseSchema,
	listKmsEditsResponseSchema,
	rollbackKmsEditRequestSchema,
	rollbackKmsEditResponseSchema,
} from "../validators/kms.validator";

const app = enterpriseRouter();

app.use(authMiddleware());
app.use(cliMiddleware());
app.use(enterpriseGuard("integrations"));
app.use(orgFeatureGuard("integrations"));
app.use("/apps/:app_id/bindings", flagGuard("project_integrations"));
app.use("/apps/:app_id/bindings/*", flagGuard("project_integrations"));
app.use("/apps/:app_id/env-type-mappings", flagGuard("project_integrations"));
app.use("/apps/:app_id/env-type-mappings/*", flagGuard("project_integrations"));

app.get(
	"/providers",
	describeRoute({
		operationId: "listEnterpriseProviders",
		summary: "List Enterprise Providers",
		tags: ["Enterprise"],
		responses: {
			200: { description: "Enterprise provider catalog", content: { "application/json": { schema: resolver(enterpriseProvidersResponseSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	EnterpriseController.getProviders,
);

app.get(
	"/org-secrets/model",
	describeRoute({
		operationId: "getEnterpriseOrgSecretModel",
		summary: "Get Enterprise Org Secret Model",
		tags: ["Enterprise"],
		responses: {
			200: { description: "Org secret model", content: { "application/json": { schema: resolver(orgSecretModelResponseSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	EnterpriseController.getOrgSecretModel,
);

app.get(
	"/provider-connections",
	describeRoute({
		operationId: "listEnterpriseProviderConnections",
		summary: "List Enterprise Provider Connections",
		tags: ["Enterprise"],
		responses: {
			200: { description: "Provider connections", content: { "application/json": { schema: resolver(providerConnectionsResponseSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	requirePermission("can_manage_org_settings", "org"),
	EnterpriseController.listProviderConnections,
);

app.post(
	"/provider-connections",
	describeRoute({
		operationId: "createEnterpriseProviderConnection",
		summary: "Create Enterprise Provider Connection",
		tags: ["Enterprise"],
		responses: {
			201: { description: "Provider connection created", content: { "application/json": { schema: resolver(providerConnectionSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	zValidator("json", createProviderConnectionRequestSchema),
	requirePermission("can_manage_org_settings", "org"),
	EnterpriseController.createProviderConnection,
);

app.patch(
	"/provider-connections/:id",
	describeRoute({
		operationId: "updateEnterpriseProviderConnection",
		summary: "Update Enterprise Provider Connection",
		tags: ["Enterprise"],
		responses: {
			200: { description: "Provider connection updated", content: { "application/json": { schema: resolver(providerConnectionSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	zValidator("json", updateProviderConnectionRequestSchema),
	requirePermission("can_manage_org_settings", "org"),
	EnterpriseController.updateProviderConnection,
);

app.get(
	"/org-secrets",
	describeRoute({
		operationId: "listEnterpriseOrgSecrets",
		summary: "List Enterprise Org Secrets",
		tags: ["Enterprise"],
		responses: {
			200: { description: "Org secrets", content: { "application/json": { schema: resolver(orgSecretsResponseSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	requirePermission("can_manage_org_settings", "org"),
	EnterpriseController.listOrgSecrets,
);

app.post(
	"/org-secrets",
	describeRoute({
		operationId: "createEnterpriseOrgSecret",
		summary: "Create Enterprise Org Secret",
		tags: ["Enterprise"],
		responses: {
			201: { description: "Org secret created", content: { "application/json": { schema: resolver(orgSecretSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	zValidator("json", createOrgSecretRequestSchema),
	requirePermission("can_manage_org_settings", "org"),
	EnterpriseController.createOrgSecret,
);

app.patch(
	"/org-secrets/:id",
	describeRoute({
		operationId: "updateEnterpriseOrgSecret",
		summary: "Update Enterprise Org Secret",
		description:
			"Success increments revision and appends kms_edit_revision, same as commit. A new value is sealed, and the previous value is sealed before it is stored in sealed_envelope. A legacy plaintext row is sealed even when the value is omitted. The HTTP body never includes the value or sealed_envelope. A purpose=kms row is rejected. A later commit that still holds the previous revision is 409 KMS_EDIT_CONFLICT.",
		tags: ["Enterprise"],
		responses: {
			200: { description: "Org secret updated", content: { "application/json": { schema: resolver(orgSecretSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	zValidator("json", updateOrgSecretRequestSchema),
	requirePermission("can_manage_org_settings", "org"),
	EnterpriseController.updateOrgSecret,
);

app.post(
	"/org-secrets/:id/preview",
	describeRoute({
		operationId: "previewEnterpriseOrgSecret",
		summary: "Preview an organization secret edit",
		description:
			"Returns the name and description diff. A new value is reported as the words value changed or value unchanged. Whitespace-only values are value unchanged. A rename onto another non-kms secret name in the same org sets validation_code ORG_SECRET_KEY_CONFLICT and writes nothing. The plaintext and sealed envelope are never returned. A purpose=kms row is not found on this route.",
		tags: ["Enterprise"],
		responses: {
			200: {
				description: "Preview diff. The stored secret is unchanged.",
				content: { "application/json": { schema: resolver(previewOrgSecretResponseSchema) } },
			},
			400: {
				description: "Secret name is empty",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			404: {
				description: "Org secret not found",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("param", orgSecretParamSchema),
	zValidator("json", previewOrgSecretRequestSchema),
	requirePermission("can_manage_org_settings", "org"),
	EnterpriseController.previewOrgSecret,
);

app.post(
	"/org-secrets/:id/commit",
	describeRoute({
		operationId: "commitEnterpriseOrgSecret",
		summary: "Commit an organization secret edit",
		description:
			"Requires the current revision. A mismatch is 409 KMS_EDIT_CONFLICT and leaves the row unchanged. A rename onto another non-kms secret name in the same org is 409 ORG_SECRET_KEY_CONFLICT and leaves the row unchanged. Success increments revision. A new value is sealed, and the previous value is sealed before it is stored in kms_edit_revision.sealed_envelope. A name-only edit seals a legacy plaintext live value and stores no envelope. Whitespace-only values do not rotate the secret. The HTTP body never includes the value or sealed_envelope. A purpose=kms row is not found on this route.",
		tags: ["Enterprise"],
		responses: {
			200: {
				description: "Secret updated. value_change is value changed or value unchanged.",
				content: { "application/json": { schema: resolver(commitOrgSecretResponseSchema) } },
			},
			400: {
				description: "Secret name is empty",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			404: {
				description: "Org secret not found",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			409: {
				description:
					"KMS_EDIT_CONFLICT returns current, the non-secret view. ORG_SECRET_KEY_CONFLICT means the new name is already used by another non-kms secret in this org. Neither response includes the value or sealed_envelope, and neither writes.",
				content: { "application/json": { schema: resolver(orgSecretEditConflictResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("param", orgSecretParamSchema),
	zValidator("json", commitOrgSecretRequestSchema),
	requirePermission("can_manage_org_settings", "org"),
	EnterpriseController.commitOrgSecret,
);

app.get(
	"/org-secrets/:id/edits",
	describeRoute({
		operationId: "listEnterpriseOrgSecretEdits",
		summary: "List organization secret edit history",
		description:
			"Returns at most 100 revisions, newest first, for one non-kms org secret. Requires can_manage_org_settings and stays inside the caller's organization. The select list omits sealed_envelope. restores_value is true when a previous envelope is stored. The response never includes sealed_envelope or secret bytes. Config and credential history stay on the KMS routes.",
		tags: ["Enterprise"],
		responses: {
			200: {
				description: "Edit history. An empty edits array means the secret has no stored revisions.",
				content: { "application/json": { schema: resolver(listKmsEditsResponseSchema) } },
			},
			403: {
				description: "Caller cannot manage org settings, or integrations are not entitled",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			404: {
				description: "Org secret not found in this organization",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("param", orgSecretParamSchema),
	requirePermission("can_manage_org_settings", "org"),
	EnterpriseController.listOrgSecretEdits,
);

app.post(
	"/org-secrets/:id/edits/:editId/rollback",
	describeRoute({
		operationId: "rollbackEnterpriseOrgSecretEdit",
		summary: "Roll back an organization secret edit",
		description:
			"Requires the current secret revision and can_manage_org_settings. The secret must belong to the caller's organization. A mismatch is 409 KMS_EDIT_CONFLICT and leaves the row unchanged. A config or credential edit id is not found on this route. Success writes the stored name and description back. A value change writes the stored sealed envelope back only when that envelope is sealed, then appends a revision whose field_changes include rollback: true. The response never includes sealed_envelope or secret bytes.",
		tags: ["Enterprise"],
		responses: {
			200: {
				description: "Secret restored. field_changes include rollback: true and no secret bytes.",
				content: { "application/json": { schema: resolver(rollbackKmsEditResponseSchema) } },
			},
			403: {
				description: "Caller cannot manage org settings, or integrations are not entitled",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			404: {
				description: "Edit or org secret not found in this organization",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			409: {
				description:
					"KMS_EDIT_CONFLICT: revision drift. current is the non-secret view and the live row is unchanged. ORG_SECRET_KEY_CONFLICT: the restored name is already used by another non-kms secret. That response has no current and writes nothing.",
				content: { "application/json": { schema: resolver(kmsHistoryConflictResponseSchema) } },
			},
			422: {
				description: "Stored history cannot be restored",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("param", orgSecretHistoryRollbackParamSchema),
	zValidator("json", rollbackKmsEditRequestSchema),
	requirePermission("can_manage_org_settings", "org"),
	EnterpriseController.rollbackOrgSecretEdit,
);

app.get(
	"/apps/:app_id/bindings",
	describeRoute({
		operationId: "listEnterpriseIntegrationBindings",
		summary: "List Enterprise Integration Bindings",
		tags: ["Enterprise"],
		responses: {
			200: { description: "Integration bindings", content: { "application/json": { schema: resolver(integrationBindingsResponseSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	requirePermission("can_manage_apps", "org"),
	EnterpriseController.listBindings,
);

app.post(
	"/apps/:app_id/bindings",
	describeRoute({
		operationId: "createEnterpriseIntegrationBinding",
		summary: "Create Enterprise Integration Binding",
		tags: ["Enterprise"],
		responses: {
			201: { description: "Integration binding created", content: { "application/json": { schema: resolver(integrationBindingSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	zValidator("json", createIntegrationBindingRequestSchema),
	requirePermission("can_manage_apps", "org"),
	EnterpriseController.createBinding,
);

app.patch(
	"/apps/:app_id/bindings/:id",
	describeRoute({
		operationId: "updateEnterpriseIntegrationBinding",
		summary: "Update Enterprise Integration Binding",
		tags: ["Enterprise"],
		responses: {
			200: { description: "Integration binding updated", content: { "application/json": { schema: resolver(integrationBindingSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	zValidator("json", updateIntegrationBindingRequestSchema),
	requirePermission("can_manage_apps", "org"),
	EnterpriseController.updateBinding,
);

app.get(
	"/apps/:app_id/env-type-mappings",
	describeRoute({
		operationId: "listEnterpriseEnvTypeMappings",
		summary: "List Enterprise Env-Type Mappings",
		tags: ["Enterprise"],
		responses: {
			200: { description: "Env-type mappings", content: { "application/json": { schema: resolver(envTypeMappingsResponseSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	requirePermission("can_manage_apps", "org"),
	EnterpriseController.listMappings,
);

app.post(
	"/apps/:app_id/env-type-mappings",
	describeRoute({
		operationId: "createEnterpriseEnvTypeMapping",
		summary: "Create Enterprise Env-Type Mapping",
		tags: ["Enterprise"],
		responses: {
			201: { description: "Env-type mapping created", content: { "application/json": { schema: resolver(envTypeMappingSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	zValidator("json", createEnvTypeMappingRequestSchema),
	requirePermission("can_manage_apps", "org"),
	EnterpriseController.createMapping,
);

app.patch(
	"/apps/:app_id/env-type-mappings/:id",
	describeRoute({
		operationId: "updateEnterpriseEnvTypeMapping",
		summary: "Update Enterprise Env-Type Mapping",
		tags: ["Enterprise"],
		responses: {
			200: { description: "Env-type mapping updated", content: { "application/json": { schema: resolver(envTypeMappingSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	zValidator("json", updateEnvTypeMappingRequestSchema),
	requirePermission("can_manage_apps", "org"),
	EnterpriseController.updateMapping,
);

app.get(
	"/sync-runs",
	describeRoute({
		operationId: "listEnterpriseSyncRuns",
		summary: "List Enterprise Sync Runs",
		tags: ["Enterprise"],
		responses: {
			200: { description: "Sync runs", content: { "application/json": { schema: resolver(syncRunsResponseSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	requirePermission("can_manage_org_settings", "org"),
	EnterpriseController.listSyncRuns,
);

app.post(
	"/sync-runs/manual",
	describeRoute({
		operationId: "createEnterpriseManualSyncRun",
		summary: "Create Enterprise Manual Sync Run",
		tags: ["Enterprise"],
		responses: {
			201: { description: "Sync run created", content: { "application/json": { schema: resolver(syncRunSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	zValidator("json", createManualSyncRunRequestSchema),
	requirePermission("can_manage_org_settings", "org"),
	EnterpriseController.createManualSyncRun,
);

app.get(
	"/sync-runs/:sync_run_id/events",
	describeRoute({
		operationId: "listEnterpriseSyncAuditEvents",
		summary: "List Enterprise Sync Audit Events",
		tags: ["Enterprise"],
		responses: {
			200: { description: "Sync audit events", content: { "application/json": { schema: resolver(syncAuditEventsResponseSchema) } } },
			500: { description: "Internal server error", content: { "application/json": { schema: resolver(errorResponseSchema) } } },
		},
	}),
	requirePermission("can_manage_org_settings", "org"),
	EnterpriseController.listSyncAuditEvents,
);

export default app;
