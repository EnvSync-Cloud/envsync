import type { Context } from "hono";

import { assertEntitled } from "envsync-api/ports/helpers";
import infoLogs, { LogTypes } from "envsync-api/ports/logger";
import { AuditLogService, EntitlementService, OrgService } from "envsync-api/ports/services";

import {
	CmkCredentialService,
	KmsCredentialEditConflictError,
	type KmsCredentialEditInput,
} from "../services/cmk-credential.service";
import { CmkService, type KmsSource } from "../services/cmk.service";
import {
	KmsEditConflictError,
	KmsEditHistoryService,
	KmsEditService,
	KmsHistoryConflictError,
	type KmsConfigEditInput,
} from "../services/kms-edit.service";

export class KmsController {
	public static readonly getConfig = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const view = await CmkService.getStatusView(orgId);
		return c.json(view);
	};

	public static readonly updateConfig = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const userId = c.get("user_id");
		const body = c.req.valid("json" as never) as {
			source: KmsSource;
			key_ref?: string | null;
			region?: string | null;
			credential_secret_id?: string | null;
		};
		const updated = await CmkService.updateConfig(orgId, body);
		await AuditLogService.notifyAuditSystem({
			action: "kms_source_changed",
			org_id: orgId,
			user_id: userId,
			message: `KMS source set to ${updated.source}`,
			details: { source: updated.source, status: updated.status },
		});
		return c.json(updated);
	};

	public static readonly previewConfig = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const body = c.req.valid("json" as never) as KmsConfigEditInput;
		const preview = await KmsEditService.preview(orgId, body);
		return c.json(preview);
	};

	public static readonly commitConfig = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const userId = c.get("user_id");
		const body = c.req.valid("json" as never) as KmsConfigEditInput & { revision: number };
		try {
			const result = await KmsEditService.commit(orgId, userId, body.revision, body);
			await AuditLogService.notifyAuditSystem({
				action: "kms_config_edited",
				org_id: orgId,
				user_id: userId,
				message: "KMS config edited",
				details: {
					revision: result.config.revision,
					field_changes: result.field_changes,
				},
			});
			return c.json(result.config);
		} catch (error) {
			if (error instanceof KmsEditConflictError) {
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

	public static readonly createCredential = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const userId = c.get("user_id");
		const body = c.req.valid("json" as never) as {
			key: string;
			value: string;
			description?: string | null;
		};
		const created = await CmkCredentialService.create({
			org_id: orgId,
			key: body.key,
			value: body.value,
			description: body.description,
		});
		await AuditLogService.notifyAuditSystem({
			action: "kms_credential_created",
			org_id: orgId,
			user_id: userId,
			message: `KMS credential created: ${created.key}`,
			details: { credential_id: created.id, key: created.key },
		});
		return c.json(created, 201);
	};

	public static readonly previewCredential = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const secretId = c.req.param("id");
		const body = c.req.valid("json" as never) as KmsCredentialEditInput;
		const preview = await CmkCredentialService.previewEdit(orgId, secretId, body);
		return c.json(preview);
	};

	public static readonly commitCredential = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const userId = c.get("user_id");
		const secretId = c.req.param("id");
		const body = c.req.valid("json" as never) as KmsCredentialEditInput & { revision: number };
		try {
			const result = await CmkCredentialService.commitEdit(orgId, secretId, userId, body.revision, body);
			await AuditLogService.notifyAuditSystem({
				action: "kms_credential_edited",
				org_id: orgId,
				user_id: userId,
				message: `KMS credential edited: ${result.credential.key}`,
				details: {
					credential_id: result.credential.id,
					revision: result.credential.revision,
					field_changes: result.field_changes,
					value_change: result.value_change,
				},
			});
			const saved = result.credential;
			return c.json({
				id: saved.id,
				org_id: saved.org_id,
				key: saved.key,
				description: saved.description,
				configured: saved.configured,
				revision: saved.revision,
				created_at: saved.created_at,
				updated_at: saved.updated_at,
				value_change: result.value_change,
			});
		} catch (error) {
			if (error instanceof KmsCredentialEditConflictError) {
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

	public static readonly listEdits = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const query = c.req.valid("query" as never) as { resource: string; id: string };
		if (query.resource === "secret" || query.resource === "org_secret") {
			await EntitlementService.assertOrgFeature(orgId, "integrations");
		}
		const edits = await KmsEditHistoryService.list(orgId, query.resource, query.id);
		return c.json({ edits });
	};

	public static readonly rollbackEdit = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const userId = c.get("user_id");
		const editId = c.req.param("id");
		const body = c.req.valid("json" as never) as { revision: number };
		try {
			const resourceType = await KmsEditHistoryService.peekResourceType(orgId, editId);
			if (resourceType === "org_secret") {
				await EntitlementService.assertOrgFeature(orgId, "integrations");
			}
			const result = await KmsEditHistoryService.rollback(orgId, userId, editId, body.revision);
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
					"KmsController",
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

	public static readonly verify = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const userId = c.get("user_id");
		const result = await CmkService.verify(orgId);
		await AuditLogService.notifyAuditSystem({
			action: "kms_verify",
			org_id: orgId,
			user_id: userId,
			message: `KMS verify ${result.ok ? "succeeded" : "failed"}`,
			details: { source: result.source, status: result.status },
		});
		return c.json(result);
	};

	public static readonly rotateKek = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const userId = c.get("user_id");
		const updated = await CmkService.rotateKek(orgId);
		await AuditLogService.notifyAuditSystem({
			action: "kms_kek_rotated",
			org_id: orgId,
			user_id: userId,
			message: "KMS KEK rotated",
			details: { kek_version: updated.kek_version },
		});
		return c.json(updated);
	};

	public static readonly attach = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const userId = c.get("user_id");
		const job = await CmkService.attach(orgId, userId);
		await AuditLogService.notifyAuditSystem({
			action: "kms_dek_rewrap_enqueued",
			org_id: orgId,
			user_id: userId,
			message: "KMS attach rewrap enqueued",
			details: { job_id: job.id, kind: job.kind },
		});
		return c.json(job, 202);
	};

	public static readonly detach = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const userId = c.get("user_id");
		const job = await CmkService.detach(orgId, userId);
		await AuditLogService.notifyAuditSystem({
			action: "kms_detach_enqueued",
			org_id: orgId,
			user_id: userId,
			message: "KMS detach to managed enqueued",
			details: { job_id: job.id },
		});
		return c.json(job, 202);
	};

	public static readonly getJob = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const job = await CmkService.getJob(orgId, c.req.param("id"));
		return c.json(job);
	};

	public static readonly listApps = async (c: Context) => {
		await assertEntitled("kms");
		const orgId = c.get("org_id");
		const apps = await CmkService.listApps(orgId);
		return c.json({ apps });
	};

	public static readonly breakGlassDetach = async (c: Context) => {
		const orgId = c.req.param("orgId");
		await OrgService.getOrg(orgId);
		const job = await CmkService.breakGlassDetach(orgId, "platform");
		return c.json(job, job.status === "succeeded" ? 200 : 202);
	};
}
