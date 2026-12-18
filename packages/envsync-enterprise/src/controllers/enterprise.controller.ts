import type { Context } from "hono";

import { assertEntitled } from "envsync-api/ports/helpers";
import infoLogs, { LogTypes } from "envsync-api/ports/logger";
import { AuditLogService, EntitlementService } from "envsync-api/ports/services";
import { EnterpriseIntegrationService } from "../services/enterprise-integration.service";
import { EnterpriseProviderService } from "../services/enterprise-provider.service";
import {
	KmsEditHistoryService,
	KmsHistoryConflictError,
	OrgSecretEditConflictError,
	OrgSecretEditService,
	type OrgSecretEditInput,
} from "../services/kms-edit.service";

export class EnterpriseController {
	public static readonly getProviders = async (c: Context) => {
		await assertEntitled("integrations");
		return c.json({
			providers: EnterpriseProviderService.listProviders(),
		});
	};

	public static readonly getOrgSecretModel = async (c: Context) => {
		await assertEntitled("integrations");
		return c.json({
			resource: "org_secret",
			description: "Org-level reusable secret material for enterprise integrations.",
			fields: ["key", "description", "provider_refs", "rotation_policy", "last_rotated_at"],
		});
	};

	public static readonly listProviderConnections = async (c: Context) => {
		await assertEntitled("integrations");
		return c.json(await EnterpriseIntegrationService.listProviderConnections(c.get("org_id")));
	};

	public static readonly createProviderConnection = async (c: Context) => {
		await assertEntitled("integrations");
		const org_id = c.get("org_id");
		const payload = c.req.valid("json" as never) as Omit<
			Parameters<typeof EnterpriseIntegrationService.createProviderConnection>[0],
			"org_id"
		>;
		const created = await EnterpriseIntegrationService.createProviderConnection({
			org_id,
			...payload,
		});
		await AuditLogService.notifyAuditSystem({
			action: "enterprise_provider_connection_created",
			org_id,
			user_id: c.get("user_id"),
			message: `Enterprise provider connection ${created.name} created.`,
			details: {
				provider_connection_id: created.id,
				provider_type: created.provider_type,
				name: created.name,
			},
		});
		return c.json(created, 201);
	};

	public static readonly updateProviderConnection = async (c: Context) => {
		await assertEntitled("integrations");
		const org_id = c.get("org_id");
		const payload = c.req.valid("json" as never);
		const updated = await EnterpriseIntegrationService.updateProviderConnection(
			c.req.param("id"),
			org_id,
			payload,
		);
		await AuditLogService.notifyAuditSystem({
			action: "enterprise_provider_connection_updated",
			org_id,
			user_id: c.get("user_id"),
			message: `Enterprise provider connection ${updated.name} updated.`,
			details: {
				provider_connection_id: updated.id,
				provider_type: updated.provider_type,
				name: updated.name,
			},
		});
		return c.json(updated);
	};

	public static readonly listOrgSecrets = async (c: Context) => {
		await assertEntitled("integrations");
		return c.json(await EnterpriseIntegrationService.listOrgSecrets(c.get("org_id")));
	};

	public static readonly createOrgSecret = async (c: Context) => {
		await assertEntitled("integrations");
		const org_id = c.get("org_id");
		const payload = c.req.valid("json" as never) as Omit<
			Parameters<typeof EnterpriseIntegrationService.createOrgSecret>[0],
			"org_id"
		>;
		const created = await EnterpriseIntegrationService.createOrgSecret({
			org_id,
			...payload,
		});
		await AuditLogService.notifyAuditSystem({
			action: "enterprise_org_secret_created",
			org_id,
			user_id: c.get("user_id"),
			message: `Enterprise org secret ${created.key} created.`,
			details: {
				org_secret_id: created.id,
				key: created.key,
			},
		});
		return c.json(created, 201);
	};

	public static readonly updateOrgSecret = async (c: Context) => {
		await assertEntitled("integrations");
		const org_id = c.get("org_id");
		const payload = c.req.valid("json" as never);
		const updated = await EnterpriseIntegrationService.updateOrgSecret(
			c.req.param("id"),
			org_id,
			payload,
			c.get("user_id"),
		);
		await AuditLogService.notifyAuditSystem({
			action: "enterprise_org_secret_updated",
			org_id,
			user_id: c.get("user_id"),
			message: `Enterprise org secret ${updated.key} updated.`,
			details: {
				org_secret_id: updated.id,
				key: updated.key,
			},
		});
		return c.json(updated);
	};

	public static readonly previewOrgSecret = async (c: Context) => {
		await assertEntitled("integrations");
		const orgId = c.get("org_id");
		const secretId = c.req.param("id");
		const body = c.req.valid("json" as never) as OrgSecretEditInput;
		const preview = await OrgSecretEditService.preview(orgId, secretId, body);
		return c.json(preview);
	};

	public static readonly commitOrgSecret = async (c: Context) => {
		await assertEntitled("integrations");
		const orgId = c.get("org_id");
		const userId = c.get("user_id");
		const secretId = c.req.param("id");
		const body = c.req.valid("json" as never) as OrgSecretEditInput & { revision: number };
		try {
			const result = await OrgSecretEditService.commit(orgId, secretId, userId, body.revision, body);
			await AuditLogService.notifyAuditSystem({
				action: "enterprise_org_secret_updated",
				org_id: orgId,
				user_id: userId,
				message: `Enterprise org secret ${result.secret.key} updated.`,
				details: {
					org_secret_id: result.secret.id,
					key: result.secret.key,
					revision: result.secret.revision,
					field_changes: result.field_changes,
					value_change: result.value_change,
				},
			});
			const saved = result.secret;
			return c.json({
				id: saved.id,
				org_id: saved.org_id,
				key: saved.key,
				description: saved.description,
				metadata: saved.metadata,
				revision: saved.revision,
				created_at: saved.created_at,
				updated_at: saved.updated_at,
				value_change: result.value_change,
			});
		} catch (error) {
			if (error instanceof OrgSecretEditConflictError) {
				return c.json(
					{
						error: error.message,
						code: error.code,
						current: error.current,
					},
					409,
				);
			}
			throw error;
		}
	};

	public static readonly listOrgSecretEdits = async (c: Context) => {
		await assertEntitled("integrations");
		const orgId = c.get("org_id");
		const secretId = c.req.param("id");
		const edits = await KmsEditHistoryService.list(orgId, "secret", secretId);
		return c.json({ edits });
	};

	public static readonly rollbackOrgSecretEdit = async (c: Context) => {
		await assertEntitled("integrations");
		const orgId = c.get("org_id");
		const userId = c.get("user_id");
		const secretId = c.req.param("id");
		const editId = c.req.param("editId");
		const body = c.req.valid("json" as never) as { revision: number };
		try {
			const result = await KmsEditHistoryService.rollbackOrgSecret(
				orgId,
				userId,
				secretId,
				editId,
				body.revision,
			);
			try {
				await AuditLogService.notifyAuditSystem({
					action: "kms_edit_rolled_back",
					org_id: orgId,
					user_id: userId,
					message: "KMS edit rolled back",
					details: {
						resource: result.resource,
						resource_id: result.id,
						revision: result.revision,
						rollback: true,
					},
				});
			} catch (error) {
				const code = error && typeof error === "object" && "code" in error && typeof error.code === "string"
					? error.code
					: "AUDIT_FAILED";
				infoLogs(
					`kms_edit_rolled_back audit_failed org=${orgId} resource=${result.id} code=${code}`,
					LogTypes.ERROR,
					"EnterpriseController",
				);
			}
			return c.json(result);
		} catch (error) {
			if (error instanceof KmsHistoryConflictError) {
				return c.json(
					{
						error: error.message,
						code: error.code,
						current: error.current,
					},
					409,
				);
			}
			throw error;
		}
	};

	public static readonly listBindings = async (c: Context) => {
		await assertEntitled("integrations");
		return c.json(await EnterpriseIntegrationService.listBindings(c.get("org_id"), c.req.param("app_id")));
	};

	public static readonly createBinding = async (c: Context) => {
		await assertEntitled("integrations");
		const org_id = c.get("org_id");
		const app_id = c.req.param("app_id");
		const payload = c.req.valid("json" as never) as Omit<
			Parameters<typeof EnterpriseIntegrationService.createBinding>[0],
			"org_id" | "app_id"
		>;
		const created = await EnterpriseIntegrationService.createBinding({
			org_id,
			app_id,
			...payload,
		});
		await AuditLogService.notifyAuditSystem({
			action: "enterprise_integration_binding_created",
			org_id,
			user_id: c.get("user_id"),
			message: `Enterprise integration binding created for app ${app_id}.`,
			details: {
				integration_binding_id: created.id,
				app_id,
				provider_type: created.provider_type,
			},
		});
		return c.json(created, 201);
	};

	public static readonly updateBinding = async (c: Context) => {
		await assertEntitled("integrations");
		const org_id = c.get("org_id");
		const app_id = c.req.param("app_id");
		const payload = c.req.valid("json" as never);
		const updated = await EnterpriseIntegrationService.updateBinding(c.req.param("id"), org_id, app_id, payload);
		await AuditLogService.notifyAuditSystem({
			action: "enterprise_integration_binding_updated",
			org_id,
			user_id: c.get("user_id"),
			message: `Enterprise integration binding ${updated.id} updated.`,
			details: {
				integration_binding_id: updated.id,
				app_id,
				provider_type: updated.provider_type,
			},
		});
		return c.json(updated);
	};

	public static readonly listMappings = async (c: Context) => {
		await assertEntitled("integrations");
		return c.json(await EnterpriseIntegrationService.listMappings(c.get("org_id"), c.req.param("app_id")));
	};

	public static readonly createMapping = async (c: Context) => {
		await assertEntitled("integrations");
		const org_id = c.get("org_id");
		const app_id = c.req.param("app_id");
		const payload = c.req.valid("json" as never) as Omit<
			Parameters<typeof EnterpriseIntegrationService.createMapping>[0],
			"org_id" | "app_id"
		>;
		const created = await EnterpriseIntegrationService.createMapping({
			org_id,
			app_id,
			...payload,
		});
		await AuditLogService.notifyAuditSystem({
			action: "enterprise_env_mapping_created",
			org_id,
			user_id: c.get("user_id"),
			message: `Enterprise env-type mapping ${created.id} created.`,
			details: {
				env_type_mapping_id: created.id,
				app_id,
				env_type_id: created.env_type_id,
				target_identifier: created.target_identifier,
			},
		});
		return c.json(created, 201);
	};

	public static readonly updateMapping = async (c: Context) => {
		await assertEntitled("integrations");
		const org_id = c.get("org_id");
		const app_id = c.req.param("app_id");
		const payload = c.req.valid("json" as never);
		const updated = await EnterpriseIntegrationService.updateMapping(c.req.param("id"), org_id, app_id, payload);
		await AuditLogService.notifyAuditSystem({
			action: "enterprise_env_mapping_updated",
			org_id,
			user_id: c.get("user_id"),
			message: `Enterprise env-type mapping ${updated.id} updated.`,
			details: {
				env_type_mapping_id: updated.id,
				app_id,
				env_type_id: updated.env_type_id,
				target_identifier: updated.target_identifier,
			},
		});
		return c.json(updated);
	};

	public static readonly listSyncRuns = async (c: Context) => {
		await assertEntitled("integrations");
		const app_id = c.req.query("app_id");
		return c.json(await EnterpriseIntegrationService.listSyncRuns(c.get("org_id"), app_id));
	};

	public static readonly createManualSyncRun = async (c: Context) => {
		await assertEntitled("integrations");
		const org_id = c.get("org_id");
		const payload = c.req.valid("json" as never) as Omit<
			Parameters<typeof EnterpriseIntegrationService.createManualSyncRun>[0],
			"org_id" | "actor_user_id"
		>;
		if (payload.app_id) {
			await EntitlementService.assertOrgFeature(org_id, "project_integrations");
		}
		const created = await EnterpriseIntegrationService.createManualSyncRun({
			org_id,
			actor_user_id: c.get("user_id"),
			...payload,
		});
		await AuditLogService.notifyAuditSystem({
			action: "enterprise_sync_run_created",
			org_id,
			user_id: c.get("user_id"),
			message: `Enterprise manual sync run ${created.id} created.`,
			details: {
				sync_run_id: created.id,
				app_id: created.app_id,
				provider_type: created.provider_type,
			},
		});
		return c.json(created, 201);
	};

	public static readonly listSyncAuditEvents = async (c: Context) => {
		await assertEntitled("integrations");
		return c.json(await EnterpriseIntegrationService.listSyncAuditEvents(c.get("org_id"), c.req.param("sync_run_id")));
	};
}
