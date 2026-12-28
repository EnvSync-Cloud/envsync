import { sql } from "kysely";
import { v4 as uuidv4 } from "uuid";

import { DB } from "envsync-api/ports/db";
import { AppError, NotFoundError, ValidationError } from "envsync-api/ports/errors";
import { KMSClient, KMS_CONFIG_SCOPE_ID } from "envsync-api/ports/kms";

const PURPOSE = "kms";

type EncryptedSecretPayload = {
	v: 1;
	ciphertext: string;
	key_version_id: string;
};

export type CmkCredentialView = {
	id: string;
	org_id: string;
	key: string;
	description: string | null;
	configured: true;
	revision: number;
	created_at: string;
	updated_at: string;
};

const VALUE_UNCHANGED = "value unchanged" as const;
const VALUE_CHANGED = "value changed" as const;

export type KmsCredentialValueChange = typeof VALUE_UNCHANGED | typeof VALUE_CHANGED;

export type KmsCredentialFieldChange = {
	field: "name" | "description";
	before: string | null;
	after: string | null;
};

export type KmsCredentialEditInput = {
	name: string;
	description?: string | null;
	value?: string | null;
};

export type KmsCredentialPreviewResult = {
	revision: number;
	before: CmkCredentialView;
	after: CmkCredentialView;
	diff: KmsCredentialFieldChange[];
	value_change: KmsCredentialValueChange;
	validation_code: string | null;
	validation_message: string | null;
};

export type KmsCredentialCommitResult = {
	credential: CmkCredentialView;
	value_change: KmsCredentialValueChange;
	field_changes: KmsCredentialFieldChange[];
};

/** Current non-secret credential rides on the 409. The row is left unchanged. */
export class KmsCredentialEditConflictError extends Error {
	readonly code = "KMS_EDIT_CONFLICT" as const;
	readonly statusCode = 409;

	constructor(public readonly current: CmkCredentialView) {
		super("KMS credential changed since it was loaded.");
		this.name = "KmsCredentialEditConflictError";
	}
}

function toIso(value: Date | string): string {
	return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function aadFor(orgId: string, secretId: string): string {
	return `org:${orgId}:kms-credential:${secretId}`;
}

function parseEncrypted(value: string): EncryptedSecretPayload {
	try {
		const parsed = JSON.parse(value) as EncryptedSecretPayload;
		if (parsed?.v !== 1 || !parsed.ciphertext || !parsed.key_version_id) {
			throw new Error("invalid");
		}
		return parsed;
	} catch {
		throw new AppError("Stored KMS credential is not in the encrypted envelope format.", 500, "CMK_CREDENTIAL_CORRUPT");
	}
}

function isKmsPurpose(metadata: unknown): boolean {
	if (!metadata || typeof metadata !== "object") {
		return false;
	}
	return (metadata as { purpose?: unknown }).purpose === PURPOSE;
}

function requireName(name: string): string {
	const trimmed = typeof name === "string" ? name.trim() : "";
	if (!trimmed) {
		throw new AppError("Credential name is required.", 400, "VALIDATION_ERROR");
	}
	return trimmed;
}

function normalizeDescription(value: string | null | undefined, current: string | null): string | null {
	if (value === undefined) return current;
	if (value === null) return null;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : null;
}

function valueChangeOf(value: string | null | undefined): KmsCredentialValueChange {
	return typeof value === "string" && value.length > 0 ? VALUE_CHANGED : VALUE_UNCHANGED;
}

function toView(row: {
	id: string;
	org_id: string;
	key: string;
	description?: string | null;
	revision?: number | null;
	created_at: Date | string;
	updated_at: Date | string;
}): CmkCredentialView {
	return {
		id: row.id,
		org_id: row.org_id,
		key: row.key,
		description: row.description ?? null,
		configured: true,
		revision: Number(row.revision ?? 1),
		created_at: toIso(row.created_at),
		updated_at: toIso(row.updated_at),
	};
}

function diffCredential(
	before: Pick<CmkCredentialView, "key" | "description">,
	after: Pick<CmkCredentialView, "key" | "description">,
): KmsCredentialFieldChange[] {
	const changes: KmsCredentialFieldChange[] = [];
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

export class CmkCredentialService {
	public static async create(input: {
		org_id: string;
		key: string;
		value: string;
		description?: string | null;
	}): Promise<CmkCredentialView> {
		const key = input.key.trim();
		if (!key) {
			throw new ValidationError("Credential key is required.");
		}
		if (!input.value) {
			throw new ValidationError("Credential value is required.");
		}

		const id = uuidv4();
		const kms = await KMSClient.getInstance();
		const encrypted = await kms.encrypt(input.org_id, KMS_CONFIG_SCOPE_ID, input.value, aadFor(input.org_id, id));
		const envelope: EncryptedSecretPayload = {
			v: 1,
			ciphertext: encrypted.ciphertext,
			key_version_id: encrypted.keyVersionId,
		};

		const now = new Date();
		const db = await DB.getInstance();
		await db
			.insertInto("org_secret")
			.values({
				id,
				org_id: input.org_id,
				key,
				value: JSON.stringify(envelope),
				description: input.description ?? null,
				metadata: { purpose: PURPOSE },
				created_at: now,
				updated_at: now,
			})
			.executeTakeFirstOrThrow();

		return toView({
			id,
			org_id: input.org_id,
			key,
			description: input.description ?? null,
			revision: 1,
			created_at: now,
			updated_at: now,
		});
	}

	public static async list(orgId: string): Promise<CmkCredentialView[]> {
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("org_secret")
			.select(["id", "org_id", "key", "description", "metadata", "revision", "created_at", "updated_at"])
			.where("org_id", "=", orgId)
			.orderBy("created_at", "desc")
			.execute();

		return rows.filter(row => isKmsPurpose(row.metadata)).map(row => toView(row));
	}

	public static async getForOrg(orgId: string, secretId: string) {
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("org_secret")
			.selectAll()
			.where("id", "=", secretId)
			.where("org_id", "=", orgId)
			.executeTakeFirst();
		if (!row || !isKmsPurpose(row.metadata)) {
			throw new NotFoundError("KmsCredential", secretId);
		}
		return row;
	}

	/**
	 * Decrypt a purpose=kms org_secret. Uses `__kms_config__` so the wrapping
	 * provider is never invoked (avoids wrapping CMK creds with the CMK).
	 */
	public static async decryptValue(orgId: string, secretId: string): Promise<string> {
		const row = await this.getForOrg(orgId, secretId);
		const envelope = parseEncrypted(row.value);
		const kms = await KMSClient.getInstance();
		const decrypted = await kms.decrypt(
			orgId,
			KMS_CONFIG_SCOPE_ID,
			envelope.ciphertext,
			aadFor(orgId, secretId),
			envelope.key_version_id,
		);
		return decrypted.plaintext;
	}

	/** Name and description diff. A new value is reported as words only. Writes nothing. */
	public static async previewEdit(
		orgId: string,
		secretId: string,
		input: KmsCredentialEditInput,
	): Promise<KmsCredentialPreviewResult> {
		const name = requireName(input.name);
		const row = await this.getForOrg(orgId, secretId);
		const before = toView(row);
		const after: CmkCredentialView = {
			...before,
			key: name,
			description: normalizeDescription(input.description, before.description),
		};
		return {
			revision: before.revision,
			before,
			after,
			diff: diffCredential(before, after),
			value_change: valueChangeOf(input.value),
			validation_code: null,
			validation_message: null,
		};
	}

	/**
	 * Commit name, description, and an optional new value when `expectedRevision` is current.
	 * A new value is encrypted with the credential AAD. The previous envelope is stored in
	 * kms_edit_revision.sealed_envelope. Responses never include plaintext or the envelope.
	 */
	public static async commitEdit(
		orgId: string,
		secretId: string,
		actorId: string,
		expectedRevision: number,
		input: KmsCredentialEditInput,
	): Promise<KmsCredentialCommitResult> {
		const name = requireName(input.name);
		const valueChange = valueChangeOf(input.value);
		const db = await DB.getInstance();
		return db.transaction().execute(async trx => {
			const locked = await trx
				.selectFrom("org_secret")
				.selectAll()
				.where("id", "=", secretId)
				.where("org_id", "=", orgId)
				.forUpdate()
				.executeTakeFirst();
			if (!locked || !isKmsPurpose(locked.metadata)) {
				throw new NotFoundError("KmsCredential", secretId);
			}
			const before = toView(locked);
			if (before.revision !== expectedRevision) {
				throw new KmsCredentialEditConflictError(before);
			}

			const description = normalizeDescription(input.description, before.description);
			let nextValue = locked.value;
			let sealed: Buffer | null = null;
			if (valueChange === VALUE_CHANGED && typeof input.value === "string") {
				const kms = await KMSClient.getInstance();
				const encrypted = await kms.encrypt(orgId, KMS_CONFIG_SCOPE_ID, input.value, aadFor(orgId, secretId));
				const envelope: EncryptedSecretPayload = {
					v: 1,
					ciphertext: encrypted.ciphertext,
					key_version_id: encrypted.keyVersionId,
				};
				nextValue = JSON.stringify(envelope);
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

			const after: CmkCredentialView = {
				...before,
				key: name,
				description,
				revision: nextRevision,
				updated_at: toIso(now),
			};
			const fieldChanges = diffCredential(before, after);
			await sql`
				INSERT INTO kms_edit_revision (
					id, org_id, resource_type, resource_id, revision, actor_id, field_changes, sealed_envelope, created_at
				) VALUES (
					${uuidv4()},
					${orgId},
					'kms_credential',
					${secretId},
					${nextRevision},
					${actorId},
					${JSON.stringify(fieldChanges)}::jsonb,
					${sealed},
					${now}
				)
			`.execute(trx);

			return {
				credential: after,
				value_change: valueChange,
				field_changes: fieldChanges,
			};
		});
	}
}
