import { sql } from "kysely";
import { v4 as uuidv4 } from "uuid";

import { DB } from "envsync-api/ports/db";
import { AppError, NotFoundError } from "envsync-api/ports/errors";
import { sealStringCredential } from "./credential-envelope";

import {
	CmkService,
	toKmsConfigView,
	type KmsConfigPlan,
	type KmsSource,
	type OrgKmsConfigView,
} from "./cmk.service";

const DIFF_FIELDS = ["source", "status", "key_ref", "region", "credential_secret_id"] as const;

export type KmsConfigEditInput = {
	source: KmsSource;
	key_ref?: string | null;
	region?: string | null;
	credential_secret_id?: string | null;
};

export type KmsConfigFieldChange = {
	field: (typeof DIFF_FIELDS)[number];
	before: string | null;
	after: string | null;
};

export type KmsConfigPreviewResult = {
	revision: number;
	before: OrgKmsConfigView;
	after: OrgKmsConfigView;
	diff: KmsConfigFieldChange[];
	validation_code: string | null;
	validation_message: string | null;
};

export type KmsConfigCommitResult = {
	config: OrgKmsConfigView;
	field_changes: KmsConfigFieldChange[];
};

/** Current non-secret view rides on the 409. The row is left unchanged. */
export class KmsEditConflictError extends Error {
	readonly code = "KMS_EDIT_CONFLICT" as const;
	readonly statusCode = 409;

	constructor(public readonly current: OrgKmsConfigView) {
		super("Organization KMS config changed since it was loaded.");
		this.name = "KmsEditConflictError";
	}
}

type Snapshot = Record<(typeof DIFF_FIELDS)[number], string | null>;

function snapshotOf(view: Pick<OrgKmsConfigView, (typeof DIFF_FIELDS)[number]>): Snapshot {
	return {
		source: view.source,
		status: view.status,
		key_ref: view.key_ref ?? null,
		region: view.region ?? null,
		credential_secret_id: view.credential_secret_id ?? null,
	};
}

function snapshotOfPlan(plan: KmsConfigPlan): Snapshot {
	return {
		source: plan.source,
		status: plan.status,
		key_ref: plan.key_ref,
		region: plan.region,
		credential_secret_id: plan.credential_secret_id,
	};
}

/** Requested fields only. Used when the plan is rejected so the diff still shows the attempt. */
function requestedSnapshot(input: KmsConfigEditInput, before: OrgKmsConfigView): Snapshot {
	if (input.source === "managed") {
		return {
			source: "managed",
			status: "active",
			key_ref: null,
			region: null,
			credential_secret_id: null,
		};
	}
	return {
		source: input.source,
		status: before.status,
		key_ref: input.key_ref ?? null,
		region: input.region ?? null,
		credential_secret_id: input.credential_secret_id ?? null,
	};
}

function diffSnapshots(before: Snapshot, after: Snapshot): KmsConfigFieldChange[] {
	const changes: KmsConfigFieldChange[] = [];
	for (const field of DIFF_FIELDS) {
		const left = before[field] ?? null;
		const right = after[field] ?? null;
		if (left !== right) {
			changes.push({ field, before: left, after: right });
		}
	}
	return changes;
}

function overlay(before: OrgKmsConfigView, snap: Snapshot): OrgKmsConfigView {
	return {
		org_id: before.org_id,
		source: snap.source as KmsSource,
		status: snap.status as OrgKmsConfigView["status"],
		key_ref: snap.key_ref,
		region: snap.region,
		credential_secret_id: snap.credential_secret_id,
		kek_version: before.kek_version,
		last_verified_at: before.last_verified_at,
		last_error: snap.source === "managed" ? null : before.last_error,
		implicit: false,
		revision: before.revision,
	};
}

function validationOf(error: unknown): { code: string; message: string } | null {
	if (error instanceof AppError) {
		return { code: error.code, message: error.message };
	}
	return null;
}

export class KmsEditService {
	/** Field diff and any validation code. Does not write org_kms_config or history. */
	public static async preview(orgId: string, input: KmsConfigEditInput): Promise<KmsConfigPreviewResult> {
		const before = await CmkService.getConfig(orgId);
		const existing = await CmkService.loadRow(orgId);
		let plan: KmsConfigPlan | null = null;
		let validation: { code: string; message: string } | null = null;
		try {
			plan = await CmkService.planConfigWrite(orgId, input, existing ?? null);
		} catch (error) {
			validation = validationOf(error);
			if (!validation) {
				throw error;
			}
		}
		const afterSnap = plan ? snapshotOfPlan(plan) : requestedSnapshot(input, before);
		const after = overlay(before, afterSnap);
		return {
			revision: before.revision,
			before,
			after,
			diff: diffSnapshots(snapshotOf(before), afterSnap),
			validation_code: validation?.code ?? null,
			validation_message: validation?.message ?? null,
		};
	}

	/**
	 * Commit the previewed fields when `expectedRevision` is still current.
	 * Validation failures and revision mismatches write nothing.
	 */
	public static async commit(
		orgId: string,
		actorId: string,
		expectedRevision: number,
		input: KmsConfigEditInput,
	): Promise<KmsConfigCommitResult> {
		const existing = await CmkService.loadRow(orgId);
		// Reject before assertNoActiveJob so a rule failure cannot reclaim jobs.
		await CmkService.planConfigWrite(orgId, input, existing ?? null);
		await CmkService.assertNoActiveJob(orgId);

		const db = await DB.getInstance();
		const fieldChanges = await db.transaction().execute(async trx => {
			const locked = await trx
				.selectFrom("org_kms_config")
				.selectAll()
				.where("org_id", "=", orgId)
				.forUpdate()
				.executeTakeFirst();
			const current = toKmsConfigView(orgId, locked ?? null);
			if (current.revision !== expectedRevision) {
				throw new KmsEditConflictError(current);
			}
			const plan = await CmkService.planConfigWrite(orgId, input, locked ?? null);
			const nextRevision = await CmkService.applyConfigPlan(trx, orgId, locked ?? null, plan);
			const changes = diffSnapshots(snapshotOf(current), snapshotOfPlan(plan));
			await sql`
				INSERT INTO kms_edit_revision (
					id, org_id, resource_type, resource_id, revision, actor_id, field_changes, sealed_envelope, created_at
				) VALUES (
					${uuidv4()},
					${orgId},
					'org_kms_config',
					${orgId},
					${nextRevision},
					${actorId},
					${JSON.stringify(changes)}::jsonb,
					NULL,
					${new Date()}
				)
			`.execute(trx);
			return { changes, resetToManaged: plan.resetToManaged };
		});

		if (fieldChanges.resetToManaged) {
			CmkService.clearKekCache(orgId);
		}
		return {
			config: await CmkService.getConfig(orgId),
			field_changes: fieldChanges.changes,
		};
	}
}

const SECRET_VALUE_UNCHANGED = "value unchanged" as const;
const SECRET_VALUE_CHANGED = "value changed" as const;

export type OrgSecretValueChange = typeof SECRET_VALUE_UNCHANGED | typeof SECRET_VALUE_CHANGED;

export type OrgSecretFieldChange = {
	field: "name" | "description";
	before: string | null;
	after: string | null;
};

export type OrgSecretEditInput = {
	name: string;
	description?: string | null;
	value?: string | null;
};

/** Public secret row. The stored value and envelope are never included. */
export type OrgSecretEditView = {
	id: string;
	org_id: string;
	key: string;
	description: string | null;
	metadata: Record<string, unknown>;
	revision: number;
	created_at: string;
	updated_at: string;
};

export type OrgSecretPreviewResult = {
	revision: number;
	before: OrgSecretEditView;
	after: OrgSecretEditView;
	diff: OrgSecretFieldChange[];
	value_change: OrgSecretValueChange;
	validation_code: string | null;
	validation_message: string | null;
};

export type OrgSecretCommitResult = {
	secret: OrgSecretEditView;
	value_change: OrgSecretValueChange;
	field_changes: OrgSecretFieldChange[];
};

/** Current non-secret view rides on the 409. The row is left unchanged. */
export class OrgSecretEditConflictError extends Error {
	readonly code = "KMS_EDIT_CONFLICT" as const;
	readonly statusCode = 409;

	constructor(public readonly current: OrgSecretEditView) {
		super("Organization secret changed since it was loaded.");
		this.name = "OrgSecretEditConflictError";
	}
}

function secretToIso(value: Date | string): string {
	return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/** Same AAD as EnterpriseIntegrationService.readOrgSecretValue. */
function integrationSecretAad(orgId: string, secretId: string): string {
	return `org:${orgId}:integration-secret:${secretId}`;
}

function isKmsPurpose(metadata: unknown): boolean {
	if (!metadata || typeof metadata !== "object") {
		return false;
	}
	return (metadata as { purpose?: unknown }).purpose === "kms";
}

function metadataRecord(value: unknown): Record<string, unknown> {
	if (value && typeof value === "object" && !Array.isArray(value)) {
		return value as Record<string, unknown>;
	}
	return {};
}

function requireSecretName(name: string): string {
	const trimmed = typeof name === "string" ? name.trim() : "";
	if (!trimmed) {
		throw new AppError("Secret name is required.", 400, "VALIDATION_ERROR");
	}
	return trimmed;
}

function normalizeSecretDescription(value: string | null | undefined, current: string | null): string | null {
	if (value === undefined) return current;
	if (value === null) return null;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : null;
}

function secretValueChangeOf(value: string | null | undefined): OrgSecretValueChange {
	return typeof value === "string" && value.length > 0 ? SECRET_VALUE_CHANGED : SECRET_VALUE_UNCHANGED;
}

function toOrgSecretView(row: {
	id: string;
	org_id: string;
	key: string;
	description?: string | null;
	metadata?: unknown;
	revision?: number | null;
	created_at: Date | string;
	updated_at: Date | string;
}): OrgSecretEditView {
	return {
		id: row.id,
		org_id: row.org_id,
		key: row.key,
		description: row.description ?? null,
		metadata: metadataRecord(row.metadata),
		revision: Number(row.revision ?? 1),
		created_at: secretToIso(row.created_at),
		updated_at: secretToIso(row.updated_at),
	};
}

function diffOrgSecret(
	before: Pick<OrgSecretEditView, "key" | "description">,
	after: Pick<OrgSecretEditView, "key" | "description">,
): OrgSecretFieldChange[] {
	const changes: OrgSecretFieldChange[] = [];
	if (before.key !== after.key) {
		changes.push({ field: "name", before: before.key, after: after.key });
	}
	if ((before.description ?? null) !== (after.description ?? null)) {
		changes.push({
			field: "description",
			before: before.description ?? null,
			after: after.description ?? null,
		});
	}
	return changes;
}

/**
 * Preview and commit for an org_secret whose purpose is not kms.
 * purpose=kms rows are not found here so they stay on the key lane.
 */
export class OrgSecretEditService {
	private static async load(orgId: string, secretId: string) {
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("org_secret")
			.selectAll()
			.where("id", "=", secretId)
			.where("org_id", "=", orgId)
			.executeTakeFirst();
		if (!row || isKmsPurpose(row.metadata)) {
			throw new NotFoundError("OrgSecret", secretId);
		}
		return row;
	}

	/** Name and description diff. A new value is words only. Writes nothing. */
	public static async preview(
		orgId: string,
		secretId: string,
		input: OrgSecretEditInput,
	): Promise<OrgSecretPreviewResult> {
		const row = await this.load(orgId, secretId);
		const name = requireSecretName(input.name);
		const before = toOrgSecretView(row);
		const after: OrgSecretEditView = {
			...before,
			key: name,
			description: normalizeSecretDescription(input.description, before.description),
		};
		return {
			revision: before.revision,
			before,
			after,
			diff: diffOrgSecret(before, after),
			value_change: secretValueChangeOf(input.value),
			validation_code: null,
			validation_message: null,
		};
	}

	/**
	 * Commit name, description, and an optional new value when `expectedRevision` is current.
	 * A new value is sealed with the integration AAD. The previous sealed value is stored in
	 * kms_edit_revision.sealed_envelope and is not returned.
	 */
	public static async commit(
		orgId: string,
		secretId: string,
		actorId: string,
		expectedRevision: number,
		input: OrgSecretEditInput,
	): Promise<OrgSecretCommitResult> {
		const valueChange = secretValueChangeOf(input.value);
		const db = await DB.getInstance();
		return db.transaction().execute(async trx => {
			const locked = await trx
				.selectFrom("org_secret")
				.selectAll()
				.where("id", "=", secretId)
				.where("org_id", "=", orgId)
				.forUpdate()
				.executeTakeFirst();
			if (!locked || isKmsPurpose(locked.metadata)) {
				throw new NotFoundError("OrgSecret", secretId);
			}
			const name = requireSecretName(input.name);
			const before = toOrgSecretView(locked);
			if (before.revision !== expectedRevision) {
				throw new OrgSecretEditConflictError(before);
			}

			const description = normalizeSecretDescription(input.description, before.description);
			let nextValue = locked.value;
			let sealed: Buffer | null = null;
			if (valueChange === SECRET_VALUE_CHANGED && typeof input.value === "string") {
				nextValue = await sealStringCredential(orgId, integrationSecretAad(orgId, secretId), input.value);
				sealed = Buffer.from(locked.value, "utf8");
			}

			const now = new Date();
			const nextRevision = before.revision + 1;
			await trx
				.updateTable("org_secret")
				.set({
					key: name,
					description,
					value: nextValue,
					revision: nextRevision,
					updated_at: now,
				})
				.where("id", "=", secretId)
				.where("org_id", "=", orgId)
				.execute();

			const after: OrgSecretEditView = {
				...before,
				key: name,
				description,
				revision: nextRevision,
				updated_at: secretToIso(now),
			};
			const fieldChanges = diffOrgSecret(before, after);
			await sql`
				INSERT INTO kms_edit_revision (
					id, org_id, resource_type, resource_id, revision, actor_id, field_changes, sealed_envelope, created_at
				) VALUES (
					${uuidv4()},
					${orgId},
					'org_secret',
					${secretId},
					${nextRevision},
					${actorId},
					${JSON.stringify(fieldChanges)}::jsonb,
					${sealed},
					${now}
				)
			`.execute(trx);

			return {
				secret: after,
				value_change: valueChange,
				field_changes: fieldChanges,
			};
		});
	}
}
