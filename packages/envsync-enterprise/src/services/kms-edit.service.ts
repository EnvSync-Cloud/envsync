import { createHash } from "node:crypto";

import { sql, type Kysely } from "kysely";
import { v4 as uuidv4 } from "uuid";

import type { Database } from "envsync-api/ports";
import { DB } from "envsync-api/ports/db";
import { AppError, ConflictError, NotFoundError } from "envsync-api/ports/errors";
import { isSealedString, sealStringCredential } from "./credential-envelope";

import {
	CmkService,
	isNeverAttachedConfig,
	toKmsConfigView,
	type KmsConfigPlan,
	type KmsSource,
	type OrgKmsConfigView,
} from "./cmk.service";

const DIFF_FIELDS = ["source", "status", "key_ref", "region", "credential_secret_id"] as const;

/** Not a public diff field. List and rollback responses strip it. */
const WRAPPING_STATE_FIELD = "wrapping_state";

const JOB_IN_PROGRESS_MESSAGE = "A KMS rewrap job is already in progress for this organization.";

function kekIsPresent(value: Buffer | Uint8Array | null | undefined): boolean {
	return Boolean(value && value.length > 0);
}

/** Hash of the wrapped KEK ciphertext. The history response never returns this. */
function kekFingerprint(value: Buffer | Uint8Array | null | undefined): string | null {
	if (!kekIsPresent(value) || !value) return null;
	return createHash("sha256").update(value).digest("hex");
}

function wrappingStateChange(snapshot: { source: string; status: string; kekSha256: string | null }) {
	return {
		field: WRAPPING_STATE_FIELD,
		source: snapshot.source,
		status: snapshot.status,
		kek_sha256: snapshot.kekSha256,
	};
}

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
			const storedChanges = [
				...changes,
				wrappingStateChange({
					source: plan.source,
					status: plan.status,
					kekSha256: plan.resetToManaged ? null : kekFingerprint(locked?.wrapped_kek),
				}),
			];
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
					${JSON.stringify(storedChanges)}::jsonb,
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

/** A blank or whitespace-only value keeps the current secret. Real spaces in a value are kept. */
export function orgSecretValueChanged(value: string | null | undefined): boolean {
	return typeof value === "string" && value.trim().length > 0;
}

function secretValueChangeOf(value: string | null | undefined): OrgSecretValueChange {
	return orgSecretValueChanged(value) ? SECRET_VALUE_CHANGED : SECRET_VALUE_UNCHANGED;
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

export const ORG_SECRET_KEY_CONFLICT = "ORG_SECRET_KEY_CONFLICT";

const ORG_SECRET_KEY_CONFLICT_MESSAGE = "Another organization secret already uses this name.";

type OrgSecretQuerier = Pick<Kysely<Database>, "selectFrom">;

/**
 * Non-kms secrets are resolved by key with no unique index. Renaming onto
 * another non-kms key in the same org makes that lookup ambiguous.
 * A purpose=kms row may share the key. The row's own current key may stay.
 */
/** Set by tests to pause after the name lock and before the uniqueness check. */
let beforeOrgSecretNameCheck: (() => Promise<void>) | null = null;

export function setBeforeOrgSecretNameCheck(hook: (() => Promise<void>) | null): void {
	beforeOrgSecretNameCheck = hook;
}

export async function lockOrgSecretName(
	trx: Kysely<Database>,
	orgId: string,
	key: string,
): Promise<void> {
	await sql`SELECT pg_advisory_xact_lock(hashtext(${orgId}), hashtext(${key}))`.execute(trx);
	if (beforeOrgSecretNameCheck) await beforeOrgSecretNameCheck();
}

export async function orgSecretKeyConflict(
	db: OrgSecretQuerier,
	orgId: string,
	secretId: string,
	nextKey: string,
	currentKey: string,
): Promise<{ code: typeof ORG_SECRET_KEY_CONFLICT; message: string } | null> {
	if (nextKey === currentKey) return null;
	const rows = await db
		.selectFrom("org_secret")
		.select(["id", "metadata"])
		.where("org_id", "=", orgId)
		.where("key", "=", nextKey)
		.where("id", "!=", secretId)
		.execute();
	if (!rows.some(row => !isKmsPurpose(row.metadata))) return null;
	return { code: ORG_SECRET_KEY_CONFLICT, message: ORG_SECRET_KEY_CONFLICT_MESSAGE };
}

export type PreparedOrgSecretValue = {
	nextValue: string;
	sealedEnvelope: Buffer | null;
	valueChanged: boolean;
};

function assertSealed(stored: string, code: string): string {
	if (!isSealedString(stored)) {
		throw new AppError("Refusing to store an unsealed organization secret.", 500, code);
	}
	return stored;
}

/**
 * A legacy plaintext row is sealed before it is archived or left as the live value.
 * History receives only that sealed form, and only when the secret material changes.
 */
export async function prepareOrgSecretValue(
	orgId: string,
	secretId: string,
	currentValue: string,
	nextPlaintext: string | null | undefined,
): Promise<PreparedOrgSecretValue> {
	const aad = integrationSecretAad(orgId, secretId);
	if (orgSecretValueChanged(nextPlaintext) && typeof nextPlaintext === "string") {
		const previous = assertSealed(
			isSealedString(currentValue)
				? currentValue
				: await sealStringCredential(orgId, aad, currentValue),
			"CREDENTIAL_ENVELOPE_INVALID",
		);
		return {
			nextValue: assertSealed(
				await sealStringCredential(orgId, aad, nextPlaintext),
				"CREDENTIAL_ENVELOPE_INVALID",
			),
			sealedEnvelope: Buffer.from(previous, "utf8"),
			valueChanged: true,
		};
	}
	return {
		nextValue: assertSealed(
			isSealedString(currentValue)
				? currentValue
				: await sealStringCredential(orgId, aad, currentValue),
			"CREDENTIAL_ENVELOPE_INVALID",
		),
		sealedEnvelope: null,
		valueChanged: false,
	};
}

export async function insertOrgSecretEditRevision(
	trx: Kysely<Database>,
	row: {
		orgId: string;
		secretId: string;
		revision: number;
		actorId: string | null;
		fieldChanges: OrgSecretFieldChange[];
		sealedEnvelope: Buffer | null;
		createdAt: Date;
	},
): Promise<void> {
	await sql`
		INSERT INTO kms_edit_revision (
			id, org_id, resource_type, resource_id, revision, actor_id, field_changes, sealed_envelope, created_at
		) VALUES (
			${uuidv4()},
			${row.orgId},
			'org_secret',
			${row.secretId},
			${row.revision},
			${row.actorId},
			${JSON.stringify(row.fieldChanges)}::jsonb,
			${row.sealedEnvelope},
			${row.createdAt}
		)
	`.execute(trx);
}

export function diffOrgSecret(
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
		const db = await DB.getInstance();
		const conflict = await orgSecretKeyConflict(db, orgId, secretId, name, row.key);
		return {
			revision: before.revision,
			before,
			after,
			diff: diffOrgSecret(before, after),
			value_change: secretValueChangeOf(input.value),
			validation_code: conflict?.code ?? null,
			validation_message: conflict?.message ?? null,
		};
	}

	/**
	 * Commit name, description, and an optional new value when `expectedRevision` is current.
	 * A new value is sealed with the integration AAD. The previous value is sealed before it is
	 * stored in kms_edit_revision.sealed_envelope. A name-only edit seals a legacy live value.
	 * The HTTP result never includes the value or the envelope.
	 */
	public static async commit(
		orgId: string,
		secretId: string,
		actorId: string,
		expectedRevision: number,
		input: OrgSecretEditInput,
	): Promise<OrgSecretCommitResult> {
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
			await lockOrgSecretName(trx, orgId, name);
			const conflict = await orgSecretKeyConflict(trx, orgId, secretId, name, locked.key);
			if (conflict) {
				throw new ConflictError(conflict.message, conflict.code);
			}

			const description = normalizeSecretDescription(input.description, before.description);
			const prepared = await prepareOrgSecretValue(orgId, secretId, locked.value, input.value);
			const valueChange = prepared.valueChanged ? SECRET_VALUE_CHANGED : SECRET_VALUE_UNCHANGED;

			const now = new Date();
			const nextRevision = before.revision + 1;
			await trx
				.updateTable("org_secret")
				.set({
					key: name,
					description,
					value: prepared.nextValue,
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
			await insertOrgSecretEditRevision(trx, {
				orgId,
				secretId,
				revision: nextRevision,
				actorId,
				fieldChanges,
				sealedEnvelope: prepared.sealedEnvelope,
				createdAt: now,
			});

			return {
				secret: after,
				value_change: valueChange,
				field_changes: fieldChanges,
			};
		});
	}
}

const CONFIG_RESOURCE = "org_kms_config";
const CREDENTIAL_RESOURCE = "kms_credential";
const SECRET_RESOURCE = "org_secret";
const HISTORY_LIST_LIMIT = 100;

const RESOURCE_ALIASES: Record<string, typeof CONFIG_RESOURCE | typeof CREDENTIAL_RESOURCE | typeof SECRET_RESOURCE> = {
	config: CONFIG_RESOURCE,
	org_kms_config: CONFIG_RESOURCE,
	key: CREDENTIAL_RESOURCE,
	credential: CREDENTIAL_RESOURCE,
	kms_credential: CREDENTIAL_RESOURCE,
	secret: SECRET_RESOURCE,
	org_secret: SECRET_RESOURCE,
};

const PUBLIC_HISTORY_FIELDS = new Set([
	"source",
	"status",
	"key_ref",
	"region",
	"credential_secret_id",
	"name",
	"description",
]);

const CONFLICT_MESSAGE: Record<string, string> = {
	[CONFIG_RESOURCE]: "Organization KMS config changed since it was loaded.",
	[CREDENTIAL_RESOURCE]: "KMS credential changed since it was loaded.",
	[SECRET_RESOURCE]: "Organization secret changed since it was loaded.",
};

export type KmsHistoryResource = "config" | "key" | "secret";

export type KmsHistoryFieldChange = {
	field?: string;
	before?: string | null;
	after?: string | null;
	rollback?: true;
};

/** Public history row. sealed_envelope is never selected or returned. */
export type KmsHistoryEntry = {
	id: string;
	revision: number;
	actor: string | null;
	time: string;
	field_changes: KmsHistoryFieldChange[];
	restores_value: boolean;
};

export type KmsHistoryCredentialCurrent = {
	id: string;
	org_id: string;
	key: string;
	description: string | null;
	configured: true;
	revision: number;
	created_at: string;
	updated_at: string;
};

export type KmsHistoryCurrent = OrgKmsConfigView | OrgSecretEditView | KmsHistoryCredentialCurrent;

/** Current non-secret view rides on the 409. The live row is left unchanged. */
export class KmsHistoryConflictError extends Error {
	readonly code = "KMS_EDIT_CONFLICT" as const;
	readonly statusCode = 409;

	constructor(
		public readonly current: KmsHistoryCurrent,
		message: string,
	) {
		super(message);
		this.name = "KmsHistoryConflictError";
	}
}

export type KmsRollbackResult = {
	resource: KmsHistoryResource;
	id: string;
	revision: number;
	field_changes: KmsHistoryFieldChange[];
	key?: string;
	description?: string | null;
	source?: KmsSource;
	status?: OrgKmsConfigView["status"];
	key_ref?: string | null;
	region?: string | null;
	credential_secret_id?: string | null;
};

type StoredRestore = {
	field: string;
	before: string | null;
};

type AppliedRestore = {
	field: string;
	live: string | null;
	restored: string | null;
};

type HistoryListRow = {
	id: string;
	revision: number | string;
	actor_id: string | null;
	field_changes: unknown;
	created_at: Date | string;
	restores_value: boolean | string | number | null;
};

function resourceTypeOf(resource: string): typeof CONFIG_RESOURCE | typeof CREDENTIAL_RESOURCE | typeof SECRET_RESOURCE {
	const mapped = RESOURCE_ALIASES[resource];
	if (!mapped) {
		throw new AppError("Unknown KMS edit resource.", 400, "VALIDATION_ERROR");
	}
	return mapped;
}

function laneOf(resourceType: string): KmsHistoryResource {
	if (resourceType === CONFIG_RESOURCE) return "config";
	if (resourceType === CREDENTIAL_RESOURCE) return "key";
	return "secret";
}

function parseJson(value: unknown): unknown {
	if (typeof value !== "string") return value;
	try {
		return JSON.parse(value) as unknown;
	} catch {
		return [];
	}
}

function isKmsSourceValue(value: string | null): value is KmsSource {
	return value === "managed" || value === "aws-kms" || value === "gcp-kms" || value === "azure-kv";
}

function isKmsStatusValue(value: string | null): value is OrgKmsConfigView["status"] {
	return (
		value === "active" ||
		value === "pending" ||
		value === "rotating" ||
		value === "unavailable" ||
		value === "disabled"
	);
}

function asFlag(value: unknown): boolean {
	return value === true || value === "t" || value === "true" || value === 1;
}

/** History bytes stay on the server. A null envelope means the edit did not change secret material. */
function envelopeText(value: unknown): string | null {
	if (value == null) return null;
	if (typeof value === "string") return value.length > 0 ? value : null;
	if (Buffer.isBuffer(value)) return value.length > 0 ? value.toString("utf8") : null;
	if (value instanceof Uint8Array) {
		return value.byteLength > 0 ? Buffer.from(value).toString("utf8") : null;
	}
	return null;
}

function sanitizeHistoryFieldChanges(value: unknown): KmsHistoryFieldChange[] {
	const parsed = parseJson(value);
	if (!Array.isArray(parsed)) return [];
	const changes: KmsHistoryFieldChange[] = [];
	for (const item of parsed) {
		if (!item || typeof item !== "object") continue;
		const row = item as Record<string, unknown>;
		const rollback = row.rollback === true;
		if (typeof row.field !== "string") {
			if (rollback) changes.push({ rollback: true });
			continue;
		}
		if (row.field === "value") {
			changes.push(rollback ? { field: "value", rollback: true } : { field: "value" });
			continue;
		}
		if (!PUBLIC_HISTORY_FIELDS.has(row.field)) continue;
		const change: KmsHistoryFieldChange = { field: row.field };
		if (rollback) change.rollback = true;
		if (typeof row.before === "string" || row.before === null) change.before = row.before;
		if (typeof row.after === "string" || row.after === null) change.after = row.after;
		changes.push(change);
	}
	return changes;
}

function changesToRestore(value: unknown): StoredRestore[] {
	const parsed = parseJson(value);
	if (!Array.isArray(parsed)) return [];
	const changes: StoredRestore[] = [];
	for (const item of parsed) {
		if (!item || typeof item !== "object") continue;
		const row = item as Record<string, unknown>;
		if (typeof row.field !== "string" || !PUBLIC_HISTORY_FIELDS.has(row.field)) continue;
		if (typeof row.before !== "string" && row.before !== null) continue;
		changes.push({ field: row.field, before: row.before });
	}
	return changes;
}

function rollbackFieldChanges(applied: AppliedRestore[], valueRestored: boolean): KmsHistoryFieldChange[] {
	const changes: KmsHistoryFieldChange[] = applied.map(change => ({
		field: change.field,
		before: change.live,
		after: change.restored,
		rollback: true as const,
	}));
	if (valueRestored) {
		changes.push({ field: "value", rollback: true });
	}
	if (changes.length === 0) {
		changes.push({ rollback: true });
	}
	return sanitizeHistoryFieldChanges(changes);
}

function invalidHistory(): never {
	throw new AppError("Stored history cannot be restored.", 422, "KMS_EDIT_INVALID");
}

type WrappingSnapshot = {
	source: string;
	status: string;
	kekSha256: string | null;
};

function afterValue(value: unknown, field: string): string | null | undefined {
	const parsed = parseJson(value);
	if (!Array.isArray(parsed)) return undefined;
	let found: string | null | undefined;
	for (const item of parsed) {
		if (!item || typeof item !== "object") continue;
		const row = item as Record<string, unknown>;
		if (row.field !== field) continue;
		if (typeof row.after === "string" || row.after === null) found = row.after;
	}
	return found;
}

function readWrappingSnapshot(value: unknown): WrappingSnapshot | null {
	const parsed = parseJson(value);
	if (!Array.isArray(parsed)) return null;
	for (const item of parsed) {
		if (!item || typeof item !== "object") continue;
		const row = item as Record<string, unknown>;
		if (row.field !== WRAPPING_STATE_FIELD) continue;
		if (typeof row.source !== "string" || typeof row.status !== "string") return null;
		if (typeof row.kek_sha256 !== "string" && row.kek_sha256 !== null) return null;
		return {
			source: row.source,
			status: row.status,
			kekSha256: row.kek_sha256,
		};
	}
	return null;
}

/**
 * Wrapping state the history row says it left behind.
 * Rows written before snapshots exist can only be restored while the live row
 * is still never-attached and has no wrapped KEK. An attached row is a conflict.
 */
function describedWrapping(
	fieldChanges: unknown,
	live: { source: string; status: string; wrapped_kek?: Buffer | Uint8Array | null },
): WrappingSnapshot {
	const stored = readWrappingSnapshot(fieldChanges);
	if (stored) return stored;
	if (!isNeverAttachedConfig(live) || kekIsPresent(live.wrapped_kek)) {
		const liveHash = kekFingerprint(live.wrapped_kek);
		return {
			source: live.source === "managed" ? "aws-kms" : "managed",
			status: live.status === "pending" ? "active" : "pending",
			kekSha256: liveHash === null ? "present" : null,
		};
	}
	const sourceAfter = afterValue(fieldChanges, "source");
	const statusAfter = afterValue(fieldChanges, "status");
	return {
		source: typeof sourceAfter === "string" ? sourceAfter : live.source,
		status: typeof statusAfter === "string" ? statusAfter : live.status,
		kekSha256: null,
	};
}

function wrappingConflict(
	orgId: string,
	locked: {
		org_id: string;
		source: string;
		status: string;
		key_ref?: string | null;
		region?: string | null;
		credential_secret_id?: string | null;
		kek_version: number;
		last_verified_at?: Date | string | null;
		last_error?: string | null;
		revision?: number | null;
	},
): never {
	const current = toKmsConfigView(orgId, locked);
	throw new KmsHistoryConflictError(
		{ ...current, revision: Number(current.revision) },
		"Organization KMS wrapping changed since this revision was saved.",
	);
}

function applyConfigRestore(
	row: {
		source: string;
		status: string;
		key_ref?: string | null;
		region?: string | null;
		credential_secret_id?: string | null;
	},
	changes: StoredRestore[],
): {
	patch: {
		source?: KmsSource;
		status?: OrgKmsConfigView["status"];
		key_ref?: string | null;
		region?: string | null;
		credential_secret_id?: string | null;
	};
	applied: AppliedRestore[];
} {
	const patch: {
		source?: KmsSource;
		status?: OrgKmsConfigView["status"];
		key_ref?: string | null;
		region?: string | null;
		credential_secret_id?: string | null;
	} = {};
	const applied: AppliedRestore[] = [];
	for (const change of changes) {
		if (change.field === "source") {
			if (!isKmsSourceValue(change.before)) invalidHistory();
			patch.source = change.before;
			applied.push({ field: "source", live: row.source, restored: change.before });
		} else if (change.field === "status") {
			if (!isKmsStatusValue(change.before)) invalidHistory();
			patch.status = change.before;
			applied.push({ field: "status", live: row.status, restored: change.before });
		} else if (change.field === "key_ref") {
			patch.key_ref = change.before;
			applied.push({ field: "key_ref", live: row.key_ref ?? null, restored: change.before });
		} else if (change.field === "region") {
			patch.region = change.before;
			applied.push({ field: "region", live: row.region ?? null, restored: change.before });
		} else if (change.field === "credential_secret_id") {
			patch.credential_secret_id = change.before;
			applied.push({
				field: "credential_secret_id",
				live: row.credential_secret_id ?? null,
				restored: change.before,
			});
		}
	}
	return { patch, applied };
}

function applyNamedRestore(
	row: { key: string; description?: string | null },
	changes: StoredRestore[],
): { key: string; description: string | null; applied: AppliedRestore[] } {
	let key = row.key;
	let description = row.description ?? null;
	const applied: AppliedRestore[] = [];
	for (const change of changes) {
		if (change.field === "name") {
			if (typeof change.before !== "string" || change.before.trim().length === 0) invalidHistory();
			key = change.before;
			applied.push({ field: "name", live: row.key, restored: change.before });
		} else if (change.field === "description") {
			description = change.before;
			applied.push({ field: "description", live: row.description ?? null, restored: change.before });
		}
	}
	return { key, description, applied };
}

async function insertHistoryRow(
	trx: Kysely<Database>,
	row: {
		orgId: string;
		resourceType: string;
		resourceId: string;
		revision: number;
		actorId: string | null;
		fieldChanges: readonly object[];
		sealedEnvelope: Buffer | null;
		createdAt: Date;
	},
): Promise<void> {
	await sql`
		INSERT INTO kms_edit_revision (
			id, org_id, resource_type, resource_id, revision, actor_id, field_changes, sealed_envelope, created_at
		) VALUES (
			${uuidv4()},
			${row.orgId},
			${row.resourceType},
			${row.resourceId},
			${row.revision},
			${row.actorId},
			${JSON.stringify(row.fieldChanges)}::jsonb,
			${row.sealedEnvelope},
			${row.createdAt}
		)
	`.execute(trx);
}

/**
 * Read and roll back kms_edit_revision rows written by config, credential, and secret edits.
 * List queries never select sealed_envelope. Rollback reads it only to write the previous
 * envelope back onto the live row, then leaves it out of the returned object.
 */
export class KmsEditHistoryService {
	public static async peekResourceType(orgId: string, editId: string): Promise<string | null> {
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("kms_edit_revision")
			.select("resource_type")
			.where("id", "=", editId)
			.where("org_id", "=", orgId)
			.executeTakeFirst();
		return row?.resource_type ?? null;
	}

	public static async list(orgId: string, resource: string, resourceId: string): Promise<KmsHistoryEntry[]> {
		const resourceType = resourceTypeOf(resource);
		const db = await DB.getInstance();
		if (resourceType === CONFIG_RESOURCE) {
			if (resourceId !== orgId) {
				throw new NotFoundError("KmsConfig", resourceId);
			}
		} else {
			const row = await db
				.selectFrom("org_secret")
				.select(["id", "metadata"])
				.where("id", "=", resourceId)
				.where("org_id", "=", orgId)
				.executeTakeFirst();
			const kms = Boolean(row && isKmsPurpose(row.metadata));
			if (!row || (resourceType === CREDENTIAL_RESOURCE) !== kms) {
				throw new NotFoundError(resourceType === CREDENTIAL_RESOURCE ? "KmsCredential" : "OrgSecret", resourceId);
			}
		}

		// Output columns are id, revision, actor, field_changes, time, and a null check.
		// sealed_envelope itself is not selected.
		const listed = await sql<HistoryListRow>`
			SELECT
				id,
				revision,
				actor_id,
				field_changes,
				created_at,
				(sealed_envelope IS NOT NULL) AS restores_value
			FROM kms_edit_revision
			WHERE org_id = ${orgId}
				AND resource_type = ${resourceType}
				AND resource_id = ${resourceId}
			ORDER BY revision DESC, created_at DESC
			LIMIT ${HISTORY_LIST_LIMIT}
		`.execute(db);

		return listed.rows.map(row => ({
			id: row.id,
			revision: Number(row.revision),
			actor: row.actor_id ?? null,
			time: secretToIso(row.created_at),
			field_changes: sanitizeHistoryFieldChanges(row.field_changes),
			restores_value: asFlag(row.restores_value),
		}));
	}

	/**
	 * Org-secret lane only. Config and credential rows stay on the KMS routes.
	 * A config edit id is not found here, so a plan without kms cannot roll wrapping back.
	 */
	public static async rollbackOrgSecret(
		orgId: string,
		actorId: string,
		secretId: string,
		editId: string,
		expectedRevision: number,
	): Promise<KmsRollbackResult> {
		return this.rollback(orgId, actorId, editId, expectedRevision, {
			resourceType: SECRET_RESOURCE,
			resourceId: secretId,
		});
	}

	/**
	 * Restore the stored non-secret fields on a history row.
	 * A value change writes that row's sealed envelope back onto the live secret.
	 * The new history row records rollback: true and, when a value moved, the displaced envelope.
	 * A stale expected revision throws and writes nothing.
	 * Config rollback also refuses when wrapping or an active rewrap job has moved.
	 */
	public static async rollback(
		orgId: string,
		actorId: string,
		editId: string,
		expectedRevision: number,
		scope?: { resourceType: typeof SECRET_RESOURCE; resourceId: string },
	): Promise<KmsRollbackResult> {
		const db = await DB.getInstance();
		const located = await db
			.selectFrom("kms_edit_revision")
			.select(["id", "resource_type", "resource_id"])
			.where("id", "=", editId)
			.where("org_id", "=", orgId)
			.executeTakeFirst();
		if (!located) {
			throw new NotFoundError("KmsEdit", editId);
		}
		const resourceType = located.resource_type;
		if (scope && (resourceType !== scope.resourceType || located.resource_id !== scope.resourceId)) {
			throw new NotFoundError("KmsEdit", editId);
		}
		if (resourceType === CONFIG_RESOURCE && located.resource_id !== orgId) {
			throw new NotFoundError("KmsConfig", located.resource_id);
		}
		if (
			resourceType !== CONFIG_RESOURCE &&
			resourceType !== CREDENTIAL_RESOURCE &&
			resourceType !== SECRET_RESOURCE
		) {
			throw new NotFoundError("KmsEdit", editId);
		}

		// A stale revision must not reclaim jobs. The transaction checks the revision again.
		if (resourceType === CONFIG_RESOURCE) {
			const preview = await db
				.selectFrom("org_kms_config")
				.select([
					"org_id",
					"source",
					"status",
					"key_ref",
					"region",
					"credential_secret_id",
					"kek_version",
					"last_verified_at",
					"last_error",
					"revision",
				])
				.where("org_id", "=", orgId)
				.executeTakeFirst();
			if (!preview) {
				throw new NotFoundError("KmsConfig", orgId);
			}
			const previewView = toKmsConfigView(orgId, preview);
			if (Number(previewView.revision) !== expectedRevision) {
				throw new KmsHistoryConflictError(
					{ ...previewView, revision: Number(previewView.revision) },
					CONFLICT_MESSAGE[CONFIG_RESOURCE] ?? "KMS edit conflict.",
				);
			}
			await CmkService.assertNoActiveJob(orgId);
		}

		const written = await db.transaction().execute(async trx => {
			if (resourceType === CONFIG_RESOURCE) {
				return this.rollbackConfig(trx, orgId, actorId, editId, expectedRevision);
			}
			return this.rollbackSecret(
				trx,
				orgId,
				actorId,
				editId,
				expectedRevision,
				resourceType,
				located.resource_id,
			);
		});

		if (written.clearCache) {
			CmkService.clearKekCache(orgId);
		}
		return written.result;
	}

	private static async rollbackConfig(
		trx: Kysely<Database>,
		orgId: string,
		actorId: string,
		editId: string,
		expectedRevision: number,
	): Promise<{ result: KmsRollbackResult; clearCache: boolean }> {
		const locked = await trx
			.selectFrom("org_kms_config")
			.select([
				"org_id",
				"source",
				"status",
				"key_ref",
				"region",
				"credential_secret_id",
				"wrapped_kek",
				"kek_version",
				"last_verified_at",
				"last_error",
				"revision",
			])
			.where("org_id", "=", orgId)
			.forUpdate()
			.executeTakeFirst();
		if (!locked) {
			throw new NotFoundError("KmsConfig", orgId);
		}
		const current = toKmsConfigView(orgId, locked);
		const liveRevision = Number(current.revision);
		if (liveRevision !== expectedRevision) {
			throw new KmsHistoryConflictError(
				{ ...current, revision: liveRevision },
				CONFLICT_MESSAGE[CONFIG_RESOURCE] ?? "KMS edit conflict.",
			);
		}

		// Attach updates this row in the same transaction as the job insert, so the
		// config lock above waits it out. A job that is already committed blocks the restore.
		const activeJob = await trx
			.selectFrom("org_kms_rewrap_job")
			.select("id")
			.where("org_id", "=", orgId)
			.where("status", "in", ["pending", "running"])
			.forUpdate()
			.executeTakeFirst();
		if (activeJob) {
			throw new ConflictError(JOB_IN_PROGRESS_MESSAGE, "KMS_JOB_IN_PROGRESS");
		}

		const history = await trx
			.selectFrom("kms_edit_revision")
			.select(["field_changes"])
			.where("id", "=", editId)
			.where("org_id", "=", orgId)
			.where("resource_type", "=", CONFIG_RESOURCE)
			.forUpdate()
			.executeTakeFirst();
		if (!history) {
			throw new NotFoundError("KmsEdit", editId);
		}

		// revision is not bumped by attach or KEK rewrap. Compare the wrapping
		// state this history row recorded, and refuse when the live row has moved.
		const described = describedWrapping(history.field_changes, locked);
		if (
			locked.source !== described.source
			|| locked.status !== described.status
			|| kekFingerprint(locked.wrapped_kek) !== described.kekSha256
		) {
			throw wrappingConflict(orgId, locked);
		}

		const { patch, applied } = applyConfigRestore(locked, changesToRestore(history.field_changes));
		const nextSource = patch.source ?? locked.source;
		const dekOnTenant = !isNeverAttachedConfig({ source: described.source, status: described.status });
		const touchesWrapping =
			(patch.source !== undefined && patch.source !== locked.source)
			|| (patch.status !== undefined && patch.status !== locked.status)
			|| (patch.key_ref !== undefined && (patch.key_ref ?? null) !== (locked.key_ref ?? null))
			|| (
				patch.credential_secret_id !== undefined
				&& (patch.credential_secret_id ?? null) !== (locked.credential_secret_id ?? null)
			)
			|| (
				patch.region !== undefined
				&& (patch.region ?? null) !== (locked.region ?? null)
			);
		if (dekOnTenant && (touchesWrapping || nextSource === "managed")) {
			throw wrappingConflict(orgId, locked);
		}

		const clearKek = nextSource === "managed";
		if (clearKek) {
			const cloudFields = ["key_ref", "region", "credential_secret_id"] as const;
			for (const field of cloudFields) {
				const live = locked[field] ?? null;
				const existing = applied.find(change => change.field === field);
				if (existing) existing.restored = null;
				else if (live !== null) applied.push({ field, live, restored: null });
				patch[field] = null;
			}
		}
		const now = new Date();
		const nextRevision = liveRevision + 1;
		const fieldChanges = rollbackFieldChanges(applied, false);
		const nextStatus = patch.status ?? locked.status;
		await trx
			.updateTable("org_kms_config")
			.set({
				...patch,
				...(clearKek ? { wrapped_kek: null, last_error: null } : {}),
				revision: nextRevision,
				updated_at: now,
			})
			.where("org_id", "=", orgId)
			.execute();
		await insertHistoryRow(trx, {
			orgId,
			resourceType: CONFIG_RESOURCE,
			resourceId: orgId,
			revision: nextRevision,
			actorId,
			fieldChanges: [
				...fieldChanges,
				wrappingStateChange({
					source: nextSource,
					status: nextStatus,
					kekSha256: clearKek ? null : kekFingerprint(locked.wrapped_kek),
				}),
			],
			sealedEnvelope: null,
			createdAt: now,
		});

		const view = toKmsConfigView(orgId, {
			...locked,
			...patch,
			revision: nextRevision,
			last_error: clearKek ? null : locked.last_error,
		});
		return {
			clearCache: (patch.source !== undefined && patch.source !== locked.source) || clearKek,
			result: {
				resource: "config",
				id: orgId,
				revision: view.revision,
				source: view.source,
				status: view.status,
				key_ref: view.key_ref,
				region: view.region,
				credential_secret_id: view.credential_secret_id,
				field_changes: fieldChanges,
			},
		};
	}

	private static async rollbackSecret(
		trx: Kysely<Database>,
		orgId: string,
		actorId: string,
		editId: string,
		expectedRevision: number,
		resourceType: typeof CREDENTIAL_RESOURCE | typeof SECRET_RESOURCE,
		resourceId: string,
	): Promise<{ result: KmsRollbackResult; clearCache: boolean }> {
		const locked = await trx
			.selectFrom("org_secret")
			.select(["id", "org_id", "key", "description", "metadata", "revision", "created_at", "updated_at"])
			.where("id", "=", resourceId)
			.where("org_id", "=", orgId)
			.forUpdate()
			.executeTakeFirst();
		const kms = Boolean(locked && isKmsPurpose(locked.metadata));
		if (!locked || (resourceType === CREDENTIAL_RESOURCE) !== kms) {
			throw new NotFoundError(resourceType === CREDENTIAL_RESOURCE ? "KmsCredential" : "OrgSecret", resourceId);
		}

		const revision = Number(locked.revision ?? 1);
		const current = kms
			? ({
					id: locked.id,
					org_id: locked.org_id,
					key: locked.key,
					description: locked.description ?? null,
					configured: true as const,
					revision,
					created_at: secretToIso(locked.created_at),
					updated_at: secretToIso(locked.updated_at),
				} satisfies KmsHistoryCredentialCurrent)
			: toOrgSecretView({ ...locked, revision });
		if (revision !== expectedRevision) {
			throw new KmsHistoryConflictError(current, CONFLICT_MESSAGE[resourceType] ?? "KMS edit conflict.");
		}

		const history = await trx
			.selectFrom("kms_edit_revision")
			.select(["field_changes", "sealed_envelope"])
			.where("id", "=", editId)
			.where("org_id", "=", orgId)
			.where("resource_type", "=", resourceType)
			.where("resource_id", "=", resourceId)
			.forUpdate()
			.executeTakeFirst();
		if (!history) {
			throw new NotFoundError("KmsEdit", editId);
		}
		const liveValue = await trx
			.selectFrom("org_secret")
			.select("value")
			.where("id", "=", resourceId)
			.where("org_id", "=", orgId)
			.executeTakeFirst();
		if (!liveValue) {
			throw new NotFoundError(resourceType === CREDENTIAL_RESOURCE ? "KmsCredential" : "OrgSecret", resourceId);
		}

		const restored = applyNamedRestore(locked, changesToRestore(history.field_changes));
		if (resourceType === SECRET_RESOURCE && restored.key !== locked.key) {
			await lockOrgSecretName(trx, orgId, restored.key);
			const nameConflict = await orgSecretKeyConflict(trx, orgId, resourceId, restored.key, locked.key);
			if (nameConflict) {
				throw new ConflictError(nameConflict.message, nameConflict.code);
			}
		}

		const restoredEnvelope = envelopeText(history.sealed_envelope);
		if (restoredEnvelope !== null && !isSealedString(restoredEnvelope)) {
			invalidHistory();
		}
		const displaced = restoredEnvelope === null ? null : Buffer.from(liveValue.value, "utf8");
		const now = new Date();
		const nextRevision = revision + 1;
		const fieldChanges = rollbackFieldChanges(restored.applied, restoredEnvelope !== null);
		await trx
			.updateTable("org_secret")
			.set({
				key: restored.key,
				description: restored.description,
				...(restoredEnvelope !== null ? { value: restoredEnvelope } : {}),
				revision: nextRevision,
				updated_at: now,
			})
			.where("id", "=", resourceId)
			.where("org_id", "=", orgId)
			.execute();
		await insertHistoryRow(trx, {
			orgId,
			resourceType,
			resourceId,
			revision: nextRevision,
			actorId,
			fieldChanges,
			sealedEnvelope: displaced,
			createdAt: now,
		});

		return {
			clearCache: false,
			result: {
				resource: laneOf(resourceType),
				id: resourceId,
				revision: nextRevision,
				key: restored.key,
				description: restored.description,
				field_changes: fieldChanges,
			},
		};
	}
}
