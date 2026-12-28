import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { CmkRewrapWorker } from "envsync-enterprise/services/cmk-rewrap.worker.ts";
import { CmkService } from "envsync-enterprise/services/cmk.service.ts";

import { EditionPolicyService } from "@/services/edition-policy.service";

import { cleanupDB, getDB, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { resetFGA, setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";

const SENTINEL = "SENTINEL_WRAPPED_KEK_NOT_A_KEY";
const PREVIEW_PATH = "/api/v1/manage/kms/config/preview";
const COMMIT_PATH = "/api/v1/manage/kms/config/commit";

let seed: SeedOrgResult;

function sentinelDigest(): string {
	return createHash("sha256").update(SENTINEL).digest("hex");
}

function assertPublicPayload(raw: string) {
	const leaked =
		raw.includes(SENTINEL) ||
		raw.includes(Buffer.from(SENTINEL).toString("base64")) ||
		raw.includes("wrapped_kek");
	expect(leaked).toBe(false);
}

function namedFields(value: unknown): string[] {
	const parsed = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
	if (!Array.isArray(parsed)) return [];
	const names: string[] = [];
	for (const row of parsed) {
		if (!row || typeof row !== "object") continue;
		const field = (row as { field?: unknown }).field;
		if (typeof field === "string") names.push(field);
	}
	return names;
}

async function insertConfig(input: {
	source: "managed" | "aws-kms";
	status: "active" | "pending";
	keyRef?: string | null;
	revision?: number;
}) {
	const db = await getDB();
	await db
		.insertInto("org_kms_config")
		.values({
			org_id: seed.org.id,
			source: input.source,
			status: input.status,
			key_ref: input.keyRef ?? null,
			region: input.source === "managed" ? null : "us-east-1",
			credential_secret_id: null,
			wrapped_kek: Buffer.from(SENTINEL),
			kek_version: 1,
			last_verified_at: null,
			last_error: null,
			revision: input.revision ?? 1,
			created_at: new Date(),
			updated_at: new Date(),
		})
		.execute();
}

async function storedConfig() {
	const db = await getDB();
	return db
		.selectFrom("org_kms_config")
		.select(["source", "status", "key_ref", "revision", "wrapped_kek"])
		.where("org_id", "=", seed.org.id)
		.executeTakeFirst();
}

async function expectStored(expected: {
	source: "managed" | "aws-kms";
	revision: number;
	key_ref: string | null;
}) {
	const row = await storedConfig();
	expect(row?.source).toBe(expected.source);
	expect(Number(row?.revision)).toBe(expected.revision);
	expect(row?.key_ref ?? null).toBe(expected.key_ref);
	const bytes = row?.wrapped_kek ? Buffer.from(row.wrapped_kek) : Buffer.alloc(0);
	expect(createHash("sha256").update(bytes).digest("hex")).toBe(sentinelDigest());
}

async function historyRows() {
	const db = await getDB();
	return db
		.selectFrom("kms_edit_revision")
		.select(["resource_type", "resource_id", "revision", "field_changes", "sealed_envelope"])
		.where("org_id", "=", seed.org.id)
		.execute();
}

async function editedAuditCount() {
	const db = await getDB();
	const rows = await db
		.selectFrom("audit_log")
		.select("action")
		.where("org_id", "=", seed.org.id)
		.where("action", "=", "kms_config_edited")
		.execute();
	return rows.length;
}

beforeEach(async () => {
	await cleanupDB();
	resetFGA();
	CmkRewrapWorker.stop();
	EditionPolicyService.clearTestOverrides();
	CmkService.clearKekCache();
	seed = await seedOrg();
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
	});
	EditionPolicyService.setTestOverrides({
		edition: "enterprise",
		deployment_mode: "hosted",
	});
});

afterEach(() => {
	CmkRewrapWorker.stop();
	CmkService.clearKekCache();
	EditionPolicyService.clearTestOverrides();
});

describe("KMS config edit lane", () => {
	test("config preview does not write", async () => {
		await insertConfig({ source: "managed", status: "active", revision: 1 });
		const res = await testRequest(PREVIEW_PATH, {
			method: "POST",
			token: seed.masterUser.token,
			body: {
				source: "aws-kms",
				key_ref: "arn:aws:kms:us-east-1:123:key/edit",
				region: "us-east-1",
			},
		});
		expect(res.status).toBe(200);
		const raw = await res.text();
		assertPublicPayload(raw);
		const body = JSON.parse(raw) as {
			revision: number;
			before: { source: string };
			after: { source: string };
			diff: Array<{ field: string; before: string | null; after: string | null }>;
			validation_code: string | null;
		};
		expect(body.revision).toBe(1);
		expect(body.before.source).toBe("managed");
		expect(body.after.source).toBe("aws-kms");
		expect(body.validation_code).toBeNull();
		expect(
			body.diff.some(row => row.field === "source" && row.before === "managed" && row.after === "aws-kms"),
		).toBe(true);
		await expectStored({ source: "managed", revision: 1, key_ref: null });
		expect(await historyRows()).toHaveLength(0);
		expect(await editedAuditCount()).toBe(0);
	});

	test("stale config revision conflicts", async () => {
		await insertConfig({ source: "managed", status: "active", revision: 1 });
		const committed = await testRequest(COMMIT_PATH, {
			method: "POST",
			token: seed.masterUser.token,
			body: {
				source: "aws-kms",
				key_ref: "arn:aws:kms:us-east-1:123:key/edit",
				region: "us-east-1",
				revision: 1,
			},
		});
		expect(committed.status).toBe(200);
		const committedRaw = await committed.text();
		assertPublicPayload(committedRaw);
		const saved = JSON.parse(committedRaw) as { source: string; revision: number };
		expect(saved.source).toBe("aws-kms");
		expect(saved.revision).toBe(2);

		const history = await historyRows();
		expect(history).toHaveLength(1);
		expect(history[0]?.resource_type).toBe("org_kms_config");
		expect(history[0]?.resource_id).toBe(seed.org.id);
		expect(Number(history[0]?.revision)).toBe(2);
		expect(history[0]?.sealed_envelope ?? null).toBeNull();
		expect(namedFields(history[0]?.field_changes)).toContain("source");
		expect(await editedAuditCount()).toBe(1);
		await expectStored({
			source: "aws-kms",
			revision: 2,
			key_ref: "arn:aws:kms:us-east-1:123:key/edit",
		});

		const stale = await testRequest(COMMIT_PATH, {
			method: "POST",
			token: seed.masterUser.token,
			body: {
				source: "gcp-kms",
				key_ref: "projects/demo/locations/us/keyRings/app/cryptoKeys/edit",
				region: "us",
				revision: 1,
			},
		});
		expect(stale.status).toBe(409);
		const staleRaw = await stale.text();
		assertPublicPayload(staleRaw);
		const conflict = JSON.parse(staleRaw) as {
			code: string;
			current: { source: string; revision: number };
		};
		expect(conflict.code).toBe("KMS_EDIT_CONFLICT");
		expect(conflict.current.source).toBe("aws-kms");
		expect(conflict.current.revision).toBe(2);
		await expectStored({
			source: "aws-kms",
			revision: 2,
			key_ref: "arn:aws:kms:us-east-1:123:key/edit",
		});
		expect(await historyRows()).toHaveLength(1);
		expect(await editedAuditCount()).toBe(1);
	});

	test("config preview keeps the detach and rotate rules", async () => {
		await insertConfig({
			source: "aws-kms",
			status: "active",
			keyRef: "arn:aws:kms:us-east-1:123:key/attached",
			revision: 1,
		});
		// Auth provisions a member cert through tenant unwrap. A fixture row has no
		// cloud credential, so that path would mark the row unavailable before the rule runs.
		const originalEnsure = CmkService.ensureTenantKek.bind(CmkService);
		CmkService.ensureTenantKek = async () => {};
		try {
			const detachPreview = await testRequest(PREVIEW_PATH, {
				method: "POST",
				token: seed.masterUser.token,
				body: {
					source: "gcp-kms",
					key_ref: "projects/demo/locations/us/keyRings/app/cryptoKeys/edit",
				},
			});
			expect(detachPreview.status).toBe(200);
			const detachPreviewRaw = await detachPreview.text();
			assertPublicPayload(detachPreviewRaw);
			expect((JSON.parse(detachPreviewRaw) as { validation_code: string | null }).validation_code).toBe(
				"CMK_DETACH_REQUIRED",
			);

			const detachCommit = await testRequest(COMMIT_PATH, {
				method: "POST",
				token: seed.masterUser.token,
				body: {
					source: "gcp-kms",
					key_ref: "projects/demo/locations/us/keyRings/app/cryptoKeys/edit",
					revision: 1,
				},
			});
			expect(detachCommit.status).toBe(422);
			const detachCommitRaw = await detachCommit.text();
			assertPublicPayload(detachCommitRaw);
			expect((JSON.parse(detachCommitRaw) as { code: string }).code).toBe("CMK_DETACH_REQUIRED");
			await expectStored({
				source: "aws-kms",
				revision: 1,
				key_ref: "arn:aws:kms:us-east-1:123:key/attached",
			});

			const rotatePreview = await testRequest(PREVIEW_PATH, {
				method: "POST",
				token: seed.masterUser.token,
				body: {
					source: "aws-kms",
					key_ref: "arn:aws:kms:us-east-1:123:key/other",
					region: "us-east-1",
				},
			});
			expect(rotatePreview.status).toBe(200);
			const rotatePreviewRaw = await rotatePreview.text();
			assertPublicPayload(rotatePreviewRaw);
			expect((JSON.parse(rotatePreviewRaw) as { validation_code: string | null }).validation_code).toBe(
				"CMK_ROTATE_KEK_REQUIRED",
			);

			const rotateCommit = await testRequest(COMMIT_PATH, {
				method: "POST",
				token: seed.masterUser.token,
				body: {
					source: "aws-kms",
					key_ref: "arn:aws:kms:us-east-1:123:key/other",
					region: "us-east-1",
					revision: 1,
				},
			});
			expect(rotateCommit.status).toBe(422);
			const rotateCommitRaw = await rotateCommit.text();
			assertPublicPayload(rotateCommitRaw);
			expect((JSON.parse(rotateCommitRaw) as { code: string }).code).toBe("CMK_ROTATE_KEK_REQUIRED");

			EditionPolicyService.setTestOverrides({
				edition: "enterprise",
				deployment_mode: "selfhosted",
			});
			const hostedPreview = await testRequest(PREVIEW_PATH, {
				method: "POST",
				token: seed.masterUser.token,
				body: {
					source: "aws-kms",
					key_ref: "arn:aws:kms:us-east-1:123:key/attached",
					region: "us-east-1",
				},
			});
			expect(hostedPreview.status).toBe(200);
			const hostedPreviewRaw = await hostedPreview.text();
			assertPublicPayload(hostedPreviewRaw);
			expect((JSON.parse(hostedPreviewRaw) as { validation_code: string | null }).validation_code).toBe(
				"CMK_HOSTED_ONLY",
			);

			const hostedCommit = await testRequest(COMMIT_PATH, {
				method: "POST",
				token: seed.masterUser.token,
				body: {
					source: "aws-kms",
					key_ref: "arn:aws:kms:us-east-1:123:key/attached",
					region: "us-east-1",
					revision: 1,
				},
			});
			expect(hostedCommit.status).toBe(403);
			const hostedCommitRaw = await hostedCommit.text();
			assertPublicPayload(hostedCommitRaw);
			expect((JSON.parse(hostedCommitRaw) as { code: string }).code).toBe("CMK_HOSTED_ONLY");

			await expectStored({
				source: "aws-kms",
				revision: 1,
				key_ref: "arn:aws:kms:us-east-1:123:key/attached",
			});
			expect(await historyRows()).toHaveLength(0);
			expect(await editedAuditCount()).toBe(0);
		} finally {
			CmkService.ensureTenantKek = originalEnsure;
		}
	});

	test("config edit refuses a non-admin", async () => {
		await insertConfig({ source: "managed", status: "active", revision: 1 });
		const developer = await seedUser(seed.org.id, seed.roles.developer.id);
		setupUserOrgTuples(developer.id, seed.org.id, {
			can_view: true,
			can_edit: true,
		});
		const before = await editedAuditCount();

		const preview = await testRequest(PREVIEW_PATH, {
			method: "POST",
			token: developer.token,
			body: { source: "aws-kms", key_ref: "arn:aws:kms:us-east-1:123:key/edit" },
		});
		expect(preview.status).toBe(403);
		assertPublicPayload(await preview.text());

		const commit = await testRequest(COMMIT_PATH, {
			method: "POST",
			token: developer.token,
			body: {
				source: "aws-kms",
				key_ref: "arn:aws:kms:us-east-1:123:key/edit",
				revision: 1,
			},
		});
		expect(commit.status).toBe(403);
		assertPublicPayload(await commit.text());
		expect(await editedAuditCount()).toBe(before);
		await expectStored({ source: "managed", revision: 1, key_ref: null });
		expect(await historyRows()).toHaveLength(0);
	});
});
