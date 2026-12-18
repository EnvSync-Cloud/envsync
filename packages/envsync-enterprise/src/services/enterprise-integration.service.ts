import { v4 as uuidv4 } from "uuid";

import { DB } from "envsync-api/ports/db";
import { ConflictError, NotFoundError, ValidationError } from "envsync-api/ports/errors";
import infoLogs, { LogTypes } from "envsync-api/ports/logger";
import { AppService } from "envsync-api/ports/services";
import { EnvTypeService } from "envsync-api/ports/services";
import {
	isSealedString,
	openStringCredential,
	sealStringCredential,
} from "./credential-envelope";
import { EnterpriseProviderService } from "./enterprise-provider.service";
import {
	diffOrgSecret,
	insertOrgSecretEditRevision,
	lockOrgSecretName,
	orgSecretKeyConflict,
	prepareOrgSecretValue,
} from "./kms-edit.service";

function integrationSecretAad(orgId: string, secretId: string): string {
	return `org:${orgId}:integration-secret:${secretId}`;
}

function toPublicOrgSecret<T extends { value: string }>(row: T): Omit<T, "value"> {
	const { value: _value, ...rest } = row;
	return rest;
}

function isKmsPurpose(metadata: unknown): boolean {
	if (!metadata || typeof metadata !== "object") {
		return false;
	}
	return (metadata as { purpose?: unknown }).purpose === "kms";
}

export class EnterpriseIntegrationService {
	public static listProviderConnections(org_id: string) {
		return DB.getInstance().then(db =>
			db
				.selectFrom("provider_connection")
				.selectAll()
				.where("org_id", "=", org_id)
				.orderBy("created_at", "desc")
				.execute(),
		);
	}

	public static async createProviderConnection(input: {
		org_id: string;
		provider_type: string;
		name: string;
		auth_config?: Record<string, unknown>;
		metadata?: Record<string, unknown>;
		status?: "active" | "inactive" | "error";
	}) {
		EnterpriseProviderService.validateProviderConnection({
			provider_type: input.provider_type,
			status: input.status,
			auth_config: input.auth_config,
		});
		EnterpriseProviderService.assertProvider(input.provider_type);
		const db = await DB.getInstance();
		const row = {
			id: uuidv4(),
			org_id: input.org_id,
			provider_type: input.provider_type,
			name: input.name,
			status: input.status ?? "active",
			auth_config: input.auth_config ?? {},
			metadata: input.metadata ?? {},
			created_at: new Date(),
			updated_at: new Date(),
		};

		await db.insertInto("provider_connection").values(row).executeTakeFirstOrThrow();
		return row;
	}

	public static async updateProviderConnection(id: string, org_id: string, input: {
		name?: string;
		auth_config?: Record<string, unknown>;
		metadata?: Record<string, unknown>;
		status?: "active" | "inactive" | "error";
	}) {
		const db = await DB.getInstance();
		const existing = await db
			.selectFrom("provider_connection")
			.selectAll()
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.executeTakeFirst();
		if (!existing) {
			throw new NotFoundError("ProviderConnection", id);
		}

		EnterpriseProviderService.validateProviderConnection({
			provider_type: existing.provider_type,
			status: input.status ?? existing.status,
			auth_config: input.auth_config ?? existing.auth_config,
		});

		await db
			.updateTable("provider_connection")
			.set({
				...input,
				updated_at: new Date(),
			})
			.where("id", "=", id)
			.executeTakeFirstOrThrow();

		return db.selectFrom("provider_connection").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
	}

	public static async listOrgSecrets(org_id: string) {
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("org_secret")
			.selectAll()
			.where("org_id", "=", org_id)
			.orderBy("created_at", "desc")
			.execute();
		const visible = rows.filter(row => !isKmsPurpose(row.metadata));
		for (const row of visible) {
			if (!isSealedString(row.value)) {
				await this.persistSealedOrgSecret(row.org_id, row.id, row.value);
			}
		}
		return visible.map(row => toPublicOrgSecret(row));
	}

	public static async createOrgSecret(input: {
		org_id: string;
		key: string;
		value: string;
		description?: string | null;
		metadata?: Record<string, unknown>;
	}) {
		if (isKmsPurpose(input.metadata)) {
			throw new ValidationError(
				"KMS credentials must be created on the Key management page.",
				"CMK_CREDENTIAL_LOCKED",
			);
		}
		const db = await DB.getInstance();
		const id = uuidv4();
		const row = {
			id,
			org_id: input.org_id,
			key: input.key,
			value: await sealStringCredential(input.org_id, integrationSecretAad(input.org_id, id), input.value),
			description: input.description ?? null,
			metadata: input.metadata ?? {},
			created_at: new Date(),
			updated_at: new Date(),
		};

		await db.transaction().execute(async trx => {
			await lockOrgSecretName(trx, input.org_id, input.key);
			const conflict = await orgSecretKeyConflict(trx, input.org_id, id, input.key, "\u0000");
			if (conflict) {
				throw new ConflictError(conflict.message, conflict.code);
			}
			await trx.insertInto("org_secret").values(row).executeTakeFirstOrThrow();
		});
		return toPublicOrgSecret(row);
	}

	public static async updateOrgSecret(
		id: string,
		org_id: string,
		input: {
			value?: string;
			description?: string | null;
			metadata?: Record<string, unknown>;
		},
		actorId?: string | null,
	) {
		const db = await DB.getInstance();
		return db.transaction().execute(async trx => {
			const existing = await trx
				.selectFrom("org_secret")
				.selectAll()
				.where("id", "=", id)
				.where("org_id", "=", org_id)
				.forUpdate()
				.executeTakeFirst();
			if (!existing) {
				throw new NotFoundError("OrgSecret", id);
			}
			if (isKmsPurpose(existing.metadata) || isKmsPurpose(input.metadata)) {
				throw new ValidationError(
					"KMS credentials cannot be updated via Integrations.",
					"CMK_CREDENTIAL_LOCKED",
				);
			}

			const prepared = await prepareOrgSecretValue(org_id, id, existing.value, input.value);
			const description = input.description !== undefined ? input.description : (existing.description ?? null);
			const now = new Date();
			const nextRevision = Number(existing.revision ?? 1) + 1;
			await trx
				.updateTable("org_secret")
				.set({
					value: prepared.nextValue,
					description,
					...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
					revision: nextRevision,
					updated_at: now,
				})
				.where("id", "=", id)
				.where("org_id", "=", org_id)
				.execute();

			await insertOrgSecretEditRevision(trx, {
				orgId: org_id,
				secretId: id,
				revision: nextRevision,
				actorId: actorId ?? null,
				fieldChanges: diffOrgSecret(
					{ key: existing.key, description: existing.description ?? null },
					{ key: existing.key, description },
				),
				sealedEnvelope: prepared.sealedEnvelope,
				createdAt: now,
			});

			const updated = await trx
				.selectFrom("org_secret")
				.selectAll()
				.where("id", "=", id)
				.where("org_id", "=", org_id)
				.executeTakeFirstOrThrow();
			return toPublicOrgSecret(updated);
		});
	}

	/**
	 * Decrypt an integration org secret at use. Plaintext legacy rows are
	 * sealed on this read. purpose=kms rows are not integration tokens.
	 */
	public static async readOrgSecretValue(org_id: string, key: string): Promise<string> {
		const db = await DB.getInstance();
		const secrets = await db
			.selectFrom("org_secret")
			.selectAll()
			.where("org_id", "=", org_id)
			.where("key", "=", key)
			.execute();
		const secret = secrets.find(row => !isKmsPurpose(row.metadata));
		if (!secret) {
			throw new NotFoundError("OrgSecret", key, "ENTERPRISE_ORG_SECRET_NOT_FOUND");
		}
		if (!isSealedString(secret.value)) {
			await this.persistSealedOrgSecret(org_id, secret.id, secret.value);
			return secret.value;
		}
		return openStringCredential(org_id, integrationSecretAad(org_id, secret.id), secret.value);
	}

	private static async persistSealedOrgSecret(orgId: string, secretId: string, plaintext: string) {
		try {
			const db = await DB.getInstance();
			await db
				.updateTable("org_secret")
				.set({
					value: await sealStringCredential(orgId, integrationSecretAad(orgId, secretId), plaintext),
					updated_at: new Date(),
				})
				.where("id", "=", secretId)
				.where("org_id", "=", orgId)
				.execute();
		} catch (error) {
			infoLogs(
				`Failed to upgrade integration secret ${secretId}: ${error instanceof Error ? error.message : "unknown error"}`,
				LogTypes.ERROR,
				"EnterpriseIntegrationService",
			);
		}
	}

	private static async assertAppInOrg(app_id: string, org_id: string) {
		const app = await AppService.getApp({ id: app_id });
		if (app.org_id !== org_id) {
			throw new ValidationError("App does not belong to your organization.");
		}
		return app;
	}

	private static async assertEnvTypeInApp(env_type_id: string, app_id: string, org_id: string) {
		const envType = await EnvTypeService.getEnvType(env_type_id);
		if (envType.org_id !== org_id || envType.app_id !== app_id) {
			throw new ValidationError("Environment type does not belong to this application.");
		}
		return envType;
	}

	public static async listBindings(org_id: string, app_id: string) {
		await this.assertAppInOrg(app_id, org_id);
		const db = await DB.getInstance();
		return db
			.selectFrom("integration_binding")
			.selectAll()
			.where("org_id", "=", org_id)
			.where("app_id", "=", app_id)
			.orderBy("created_at", "desc")
			.execute();
	}

	public static async createBinding(input: {
		org_id: string;
		app_id: string;
		provider_connection_id: string;
		provider_type: string;
		is_enabled?: boolean;
		metadata?: Record<string, unknown>;
	}) {
		EnterpriseProviderService.assertProvider(input.provider_type);
		await this.assertAppInOrg(input.app_id, input.org_id);
		const db = await DB.getInstance();
		const connection = await db
			.selectFrom("provider_connection")
			.selectAll()
			.where("id", "=", input.provider_connection_id)
			.where("org_id", "=", input.org_id)
			.executeTakeFirst();
		if (!connection) {
			throw new NotFoundError("ProviderConnection", input.provider_connection_id);
		}

		EnterpriseProviderService.validateBinding({
			provider_type: input.provider_type,
			connection_provider_type: connection.provider_type,
			metadata: input.metadata,
		});

		const row = {
			id: uuidv4(),
			org_id: input.org_id,
			app_id: input.app_id,
			provider_connection_id: input.provider_connection_id,
			provider_type: input.provider_type,
			is_enabled: input.is_enabled ?? true,
			metadata: input.metadata ?? {},
			created_at: new Date(),
			updated_at: new Date(),
		};
		await db.insertInto("integration_binding").values(row).executeTakeFirstOrThrow();
		return row;
	}

	public static async updateBinding(id: string, org_id: string, app_id: string, input: {
		is_enabled?: boolean;
		metadata?: Record<string, unknown>;
	}) {
		await this.assertAppInOrg(app_id, org_id);
		const db = await DB.getInstance();
		const existing = await db
			.selectFrom("integration_binding")
			.selectAll()
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.where("app_id", "=", app_id)
			.executeTakeFirst();
		if (!existing) {
			throw new NotFoundError("IntegrationBinding", id);
		}

		const connection = await db
			.selectFrom("provider_connection")
			.selectAll()
			.where("id", "=", existing.provider_connection_id)
			.where("org_id", "=", org_id)
			.executeTakeFirst();
		if (!connection) {
			throw new NotFoundError("ProviderConnection", existing.provider_connection_id);
		}

		EnterpriseProviderService.validateBinding({
			provider_type: existing.provider_type,
			connection_provider_type: connection.provider_type,
			metadata: input.metadata ?? existing.metadata,
		});

		await db
			.updateTable("integration_binding")
			.set({
				...input,
				updated_at: new Date(),
			})
			.where("id", "=", id)
			.executeTakeFirstOrThrow();

		return db.selectFrom("integration_binding").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
	}

	public static async listMappings(org_id: string, app_id: string) {
		await this.assertAppInOrg(app_id, org_id);
		const db = await DB.getInstance();
		return db
			.selectFrom("env_type_mapping")
			.selectAll()
			.where("org_id", "=", org_id)
			.where("app_id", "=", app_id)
			.orderBy("created_at", "desc")
			.execute();
	}

	public static async createMapping(input: {
		org_id: string;
		app_id: string;
		env_type_id: string;
		integration_binding_id: string;
		target_identifier: string;
		branch_ref?: string | null;
		path_prefix?: string | null;
		metadata?: Record<string, unknown>;
	}) {
		await this.assertAppInOrg(input.app_id, input.org_id);
		await this.assertEnvTypeInApp(input.env_type_id, input.app_id, input.org_id);
		const db = await DB.getInstance();
		const binding = await db
			.selectFrom("integration_binding")
			.selectAll()
			.where("id", "=", input.integration_binding_id)
			.where("org_id", "=", input.org_id)
			.where("app_id", "=", input.app_id)
			.executeTakeFirst();
		if (!binding) {
			throw new NotFoundError("IntegrationBinding", input.integration_binding_id);
		}

		EnterpriseProviderService.validateMapping({
			provider_type: binding.provider_type,
			target_identifier: input.target_identifier,
			branch_ref: input.branch_ref,
			path_prefix: input.path_prefix,
			metadata: input.metadata,
		});

		const row = {
			id: uuidv4(),
			org_id: input.org_id,
			app_id: input.app_id,
			env_type_id: input.env_type_id,
			integration_binding_id: input.integration_binding_id,
			target_identifier: input.target_identifier,
			branch_ref: input.branch_ref ?? null,
			path_prefix: input.path_prefix ?? null,
			metadata: input.metadata ?? {},
			created_at: new Date(),
			updated_at: new Date(),
		};
		await db.insertInto("env_type_mapping").values(row).executeTakeFirstOrThrow();
		return row;
	}

	public static async updateMapping(id: string, org_id: string, app_id: string, input: {
		target_identifier?: string;
		branch_ref?: string | null;
		path_prefix?: string | null;
		metadata?: Record<string, unknown>;
	}) {
		await this.assertAppInOrg(app_id, org_id);
		const db = await DB.getInstance();
		const existing = await db
			.selectFrom("env_type_mapping")
			.selectAll()
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.where("app_id", "=", app_id)
			.executeTakeFirst();
		if (!existing) {
			throw new NotFoundError("EnvTypeMapping", id);
		}

		const binding = await db
			.selectFrom("integration_binding")
			.selectAll()
			.where("id", "=", existing.integration_binding_id)
			.where("org_id", "=", org_id)
			.where("app_id", "=", app_id)
			.executeTakeFirst();
		if (!binding) {
			throw new NotFoundError("IntegrationBinding", existing.integration_binding_id);
		}

		EnterpriseProviderService.validateMapping({
			provider_type: binding.provider_type,
			target_identifier: input.target_identifier ?? existing.target_identifier,
			branch_ref: input.branch_ref ?? existing.branch_ref,
			path_prefix: input.path_prefix ?? existing.path_prefix,
			metadata: input.metadata ?? existing.metadata,
		});

		await db
			.updateTable("env_type_mapping")
			.set({
				...input,
				updated_at: new Date(),
			})
			.where("id", "=", id)
			.executeTakeFirstOrThrow();

		return db.selectFrom("env_type_mapping").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
	}

	public static async listSyncRuns(org_id: string, app_id?: string) {
		const db = await DB.getInstance();
		let query = db
			.selectFrom("sync_run")
			.selectAll()
			.where("org_id", "=", org_id)
			.orderBy("started_at", "desc");
		if (app_id) {
			await this.assertAppInOrg(app_id, org_id);
			query = query.where("app_id", "=", app_id);
		}
		return query.execute();
	}

	public static async createManualSyncRun(input: {
		org_id: string;
		app_id?: string | null;
		provider_type: string;
		actor_user_id?: string | null;
		metadata?: Record<string, unknown>;
	}) {
		EnterpriseProviderService.assertProvider(input.provider_type);
		if (input.app_id) {
			await this.assertAppInOrg(input.app_id, input.org_id);
		}
		const db = await DB.getInstance();
		const now = new Date();
		const run = {
			id: uuidv4(),
			org_id: input.org_id,
			app_id: input.app_id ?? null,
			provider_type: input.provider_type,
			status: "pending" as const,
			actor_user_id: input.actor_user_id ?? null,
			started_at: now,
			completed_at: null,
			error_message: null,
			metadata: input.metadata ?? {},
			created_at: now,
			updated_at: now,
		};
		await db.insertInto("sync_run").values(run).executeTakeFirstOrThrow();

		await db.insertInto("sync_audit_event").values({
			id: uuidv4(),
			org_id: input.org_id,
			sync_run_id: run.id,
			app_id: input.app_id ?? null,
			env_type_id: null,
			provider_type: input.provider_type,
			action: "manual_sync_requested",
			result: "info",
			actor_user_id: input.actor_user_id ?? null,
			details: input.metadata ?? {},
			created_at: now,
			updated_at: now,
		}).executeTakeFirstOrThrow();

		const { EnterpriseSyncService } = await import("./enterprise-sync.service");
		await EnterpriseSyncService.executeRun(run.id);

		return db
			.selectFrom("sync_run")
			.selectAll()
			.where("id", "=", run.id)
			.executeTakeFirstOrThrow();
	}

	public static async listSyncAuditEvents(org_id: string, sync_run_id: string) {
		const db = await DB.getInstance();
		const run = await db
			.selectFrom("sync_run")
			.selectAll()
			.where("id", "=", sync_run_id)
			.where("org_id", "=", org_id)
			.executeTakeFirst();
		if (!run) {
			throw new NotFoundError("SyncRun", sync_run_id);
		}
		return db
			.selectFrom("sync_audit_event")
			.selectAll()
			.where("org_id", "=", org_id)
			.where("sync_run_id", "=", sync_run_id)
			.orderBy("created_at", "asc")
			.execute();
	}
}
