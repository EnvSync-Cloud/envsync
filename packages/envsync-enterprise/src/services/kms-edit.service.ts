import { sql } from "kysely";
import { v4 as uuidv4 } from "uuid";

import { DB } from "envsync-api/ports/db";
import { AppError } from "envsync-api/ports/errors";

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
