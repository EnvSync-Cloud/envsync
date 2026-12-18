import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "kysely";

import { CmkCloudProvider } from "envsync-enterprise/services/cmk-cloud.provider.ts";
import { CmkCredentialService } from "envsync-enterprise/services/cmk-credential.service.ts";
import { CmkRewrapWorker } from "envsync-enterprise/services/cmk-rewrap.worker.ts";
import { CmkService, registerCmkTenantWrappingProvider } from "envsync-enterprise/services/cmk.service.ts";
import { EnterpriseIntegrationService } from "envsync-enterprise/services/enterprise-integration.service.ts";

import { KMSClient } from "@/libs/kms/client";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { OrgFeatureGrantService } from "@/services/org-feature-grant.service";

import { cleanupDB, getDB, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { resetFGA, setupUserOrgTuples } from "../helpers/fga";
import { resetMockKmsTenantWrapping, setMockKmsTenantRewrap } from "../helpers/kms";
import { testRequest } from "../helpers/request";

const WRAPPED_SENTINEL = "SENTINEL_WRAPPED_KEK_NOT_A_KEY";
const PREVIOUS = "SENTINEL_KMS_HISTORY_PREVIOUS";
const NEXT = "SENTINEL_KMS_HISTORY_NEXT";
const KEY_A = "arn:aws:kms:us-east-1:123:key/alpha";
const KEY_B = "arn:aws:kms:us-east-1:123:key/beta";
const REGION = "us-east-1";

let seed: SeedOrgResult;

function digest(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

function hasOwn(value: unknown, key: string): boolean {
	if (Array.isArray(value)) return value.some(item => hasOwn(item, key));
	if (!value || typeof value !== "object") return false;
	for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) {
		if (childKey === key) return true;
		if (hasOwn(child, key)) return true;
	}
	return false;
}

function hidesMaterial(raw: string, secrets: string[]): boolean {
	const leaked = secrets.some(secret => raw.includes(secret) || raw.includes(Buffer.from(secret).toString("base64")));
	return !leaked && !raw.includes("sealed_envelope") && !raw.includes("wrapped_kek") && !raw.includes("ciphertext") && !raw.includes("key_version_id");
}

function changesText(value: unknown): string {
	const parsed = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
	return JSON.stringify(parsed);
}

function hasRollbackFlag(value: unknown): boolean {
	const text = changesText(value);
	return text.includes('"rollback":true') || text.includes('"rollback": true');
}

async function insertConfig(options?: { wrapped?: boolean }) {
	const db = await getDB();
	const wrapped = options?.wrapped !== false;
	await db
		.insertInto("org_kms_config")
		.values({
			org_id: seed.org.id,
			source: "managed",
			status: "active",
			key_ref: null,
			region: null,
			credential_secret_id: null,
			wrapped_kek: wrapped ? Buffer.from(WRAPPED_SENTINEL) : null,
			kek_version: 1,
			last_verified_at: null,
			last_error: null,
			revision: 1,
			created_at: new Date(),
			updated_at: new Date(),
		})
		.execute();
}

async function configState() {
	const db = await getDB();
	const row = await db
		.selectFrom("org_kms_config")
		.select(["source", "status", "key_ref", "region", "credential_secret_id", "revision", "wrapped_kek"])
		.where("org_id", "=", seed.org.id)
		.executeTakeFirstOrThrow();
	return {
		source: row.source,
		status: row.status,
		key_ref: row.key_ref ?? null,
		region: row.region ?? null,
		credential_secret_id: row.credential_secret_id ?? null,
		revision: Number(row.revision),
		kekBytes: row.wrapped_kek ? Buffer.from(row.wrapped_kek).length : 0,
	};
}

function wrappingSnapshot(value: unknown): { source?: string; status?: string; kek_sha256?: string | null } | null {
	const parsed = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
	if (!Array.isArray(parsed)) return null;
	for (const item of parsed) {
		if (!item || typeof item !== "object") continue;
		const row = item as { field?: unknown; source?: string; status?: string; kek_sha256?: string | null };
		if (row.field === "wrapping_state") return row;
	}
	return null;
}

function plusGrant(orgId: string) {
	const stamp = "2026-12-18T00:00:00.000Z";
	return {
		org_id: orgId,
		plan: "plus" as const,
		features: ["oidc", "saml", "rotation", "integrations"] as ("oidc" | "saml" | "rotation" | "integrations")[],
		limits: null,
		overlay_features: [] as [],
		source: "seed",
		updated_by: "test",
		created_at: stamp,
		updated_at: stamp,
	};
}

function createTestCloudAdapter() {
	const key = createHash("sha256").update("envsync-test-cmk").digest();
	return {
		wrap: async ({ plaintext }: { plaintext: Buffer }) => {
			const iv = randomBytes(12);
			const cipher = createCipheriv("aes-256-gcm", key, iv);
			const enc = Buffer.concat([cipher.update(plaintext), cipher.final()]);
			return Buffer.concat([iv, cipher.getAuthTag(), enc]);
		},
		unwrap: async ({ ciphertext }: { ciphertext: Buffer }) => {
			const iv = ciphertext.subarray(0, 12);
			const tag = ciphertext.subarray(12, 28);
			const enc = ciphertext.subarray(28);
			const decipher = createDecipheriv("aes-256-gcm", key, iv);
			decipher.setAuthTag(tag);
			return Buffer.concat([decipher.update(enc), decipher.final()]);
		},
	};
}

async function commitCloudConfig(revision: number, keyRef: string, credentialId?: string) {
	const res = await testRequest("/api/v1/manage/kms/config/commit", {
		method: "POST",
		token: seed.masterUser.token,
		body: {
			source: "aws-kms",
			key_ref: keyRef,
			region: REGION,
			...(credentialId ? { credential_secret_id: credentialId } : {}),
			revision,
		},
	});
	const raw = await res.text();
	return { status: res.status, raw };
}

async function createOrgSecret(key = "github-app") {
	const res = await testRequest("/api/v1/manage/enterprise/org-secrets", {
		method: "POST",
		token: seed.masterUser.token,
		body: { key, value: PREVIOUS, description: "prod" },
	});
	expect(res.status).toBe(201);
	const raw = await res.text();
	expect(hidesMaterial(raw, [PREVIOUS, NEXT, WRAPPED_SENTINEL])).toBe(true);
	return JSON.parse(raw) as { id: string; key: string };
}

async function secretHistory(id: string, token = seed.masterUser.token) {
	const res = await testRequest(`/api/v1/manage/enterprise/org-secrets/${id}/edits`, { token });
	const raw = await res.text();
	return { status: res.status, raw, body: JSON.parse(raw) as { edits?: HistoryEdit[]; code?: string; error?: string } };
}

async function createCredential(key: string, value: string) {
	const res = await testRequest("/api/v1/manage/kms/credentials", {
		method: "POST",
		token: seed.masterUser.token,
		body: { key, value, description: "prod" },
	});
	expect(res.status).toBe(201);
	const raw = await res.text();
	expect(hidesMaterial(raw, [value, PREVIOUS, NEXT, WRAPPED_SENTINEL])).toBe(true);
	return JSON.parse(raw) as { id: string; key: string; revision?: number };
}

async function historyFor(resource: string, id: string) {
	const res = await testRequest("/api/v1/manage/kms/edits", {
		token: seed.masterUser.token,
		query: { resource, id },
	});
	const raw = await res.text();
	return { status: res.status, raw, body: JSON.parse(raw) as { edits?: HistoryEdit[] } };
}

type HistoryEdit = {
	id: string;
	revision: number;
	actor: string | null;
	time: string;
	field_changes: Array<{ field?: string; before?: string | null; after?: string | null; rollback?: boolean }>;
	restores_value: boolean;
};

async function storedSecret(id: string) {
	const db = await getDB();
	return db
		.selectFrom("org_secret")
		.select(["key", "value", "revision"])
		.where("id", "=", id)
		.executeTakeFirstOrThrow();
}

async function historyCount(resourceType: string, resourceId: string) {
	const db = await getDB();
	return db
		.selectFrom("kms_edit_revision")
		.select(["id", "revision", "field_changes", "actor_id"])
		.where("org_id", "=", seed.org.id)
		.where("resource_type", "=", resourceType)
		.where("resource_id", "=", resourceId)
		.orderBy("revision", "desc")
		.execute();
}

beforeEach(async () => {
	await cleanupDB();
	resetFGA();
	CmkRewrapWorker.stop();
	EditionPolicyService.clearTestOverrides();
	OrgFeatureGrantService.clearTestOverrides();
	CmkCloudProvider.setTestAdapter(null);
	KMSClient.setTenantWrappingProvider(null);
	resetMockKmsTenantWrapping();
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
	OrgFeatureGrantService.clearTestOverrides();
	CmkCloudProvider.setTestAdapter(null);
	KMSClient.setTenantWrappingProvider(null);
	resetMockKmsTenantWrapping();
});

describe("KMS edit history", () => {
	test("config history lists fields only", async () => {
		await insertConfig();
		const committed = await testRequest("/api/v1/manage/kms/config/commit", {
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
		expect(hidesMaterial(await committed.text(), [WRAPPED_SENTINEL])).toBe(true);

		const listed = await historyFor("config", seed.org.id);
		expect(listed.status).toBe(200);
		expect(hidesMaterial(listed.raw, [WRAPPED_SENTINEL])).toBe(true);
		const edits = listed.body.edits ?? [];
		expect(edits.length).toBe(1);
		const edit = edits[0];
		expect(edit?.actor).toBe(seed.masterUser.id);
		expect(typeof edit?.time).toBe("string");
		expect((edit?.time ?? "").length > 0).toBe(true);
		expect(Number(edit?.revision)).toBe(2);
		expect(edit?.restores_value).toBe(false);
		expect(
			(edit?.field_changes ?? []).some(
				row => row.field === "source" && row.before === "managed" && row.after === "aws-kms",
			),
		).toBe(true);
		expect(hasOwn(listed.body, "sealed_envelope")).toBe(false);
		expect(hasOwn(listed.body, "wrapped_kek")).toBe(false);
	});

	test("credential rollback restores the envelope and hides it", async () => {
		const created = await createCredential("aws-prod", PREVIOUS);
		const committed = await testRequest(`/api/v1/manage/kms/credentials/${created.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: {
				name: "aws-prod",
				description: "prod",
				value: NEXT,
				revision: 1,
			},
		});
		expect(committed.status).toBe(200);
		expect(hidesMaterial(await committed.text(), [PREVIOUS, NEXT])).toBe(true);

		const listed = await historyFor("key", created.id);
		expect(listed.status).toBe(200);
		expect(hidesMaterial(listed.raw, [PREVIOUS, NEXT])).toBe(true);
		const edit = listed.body.edits?.[0];
		expect(edit?.restores_value).toBe(true);
		expect(hasOwn(listed.body, "sealed_envelope")).toBe(false);
		expect(hasOwn(listed.body, "wrapped_kek")).toBe(false);

		const rolled = await testRequest(`/api/v1/manage/kms/edits/${edit?.id}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: 2 },
		});
		expect(rolled.status).toBe(200);
		const raw = await rolled.text();
		expect(hidesMaterial(raw, [PREVIOUS, NEXT])).toBe(true);
		const body = JSON.parse(raw) as { resource: string; revision: number; key: string };
		expect(body.resource).toBe("key");
		expect(body.revision).toBe(3);
		expect(body.key).toBe("aws-prod");
		expect(hasOwn(body, "sealed_envelope")).toBe(false);
		expect(hasOwn(body, "wrapped_kek")).toBe(false);

		const stored = await storedSecret(created.id);
		expect(Number(stored.revision)).toBe(3);
		expect(stored.value.includes(PREVIOUS)).toBe(false);
		expect(stored.value.includes(NEXT)).toBe(false);
		const plaintext = await CmkCredentialService.decryptValue(seed.org.id, created.id);
		expect(digest(plaintext)).toBe(digest(PREVIOUS));
		expect(digest(plaintext) === digest(NEXT)).toBe(false);
	});

	test("rollback conflict", async () => {
		const created = await createCredential("kept-name", PREVIOUS);
		const committed = await testRequest(`/api/v1/manage/kms/credentials/${created.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "other-name", description: "prod", revision: 1 },
		});
		expect(committed.status).toBe(200);
		expect(hidesMaterial(await committed.text(), [PREVIOUS, NEXT])).toBe(true);

		const listed = await historyFor("key", created.id);
		expect(listed.status).toBe(200);
		const editId = listed.body.edits?.[0]?.id;
		expect(typeof editId).toBe("string");

		const stale = await testRequest(`/api/v1/manage/kms/edits/${editId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: 1 },
		});
		expect(stale.status).toBe(409);
		const raw = await stale.text();
		expect(hidesMaterial(raw, [PREVIOUS, NEXT])).toBe(true);
		const conflict = JSON.parse(raw) as { code: string; current: { key: string; revision: number } };
		expect(conflict.code).toBe("KMS_EDIT_CONFLICT");
		expect(conflict.current.key).toBe("other-name");
		expect(conflict.current.revision).toBe(2);
		expect(hasOwn(conflict, "value")).toBe(false);
		expect(hasOwn(conflict, "sealed_envelope")).toBe(false);

		const stored = await storedSecret(created.id);
		expect(stored.key).toBe("other-name");
		expect(Number(stored.revision)).toBe(2);
		expect((await historyCount("kms_credential", created.id)).length).toBe(1);
	});

	test("rollback appends a revision", async () => {
		const created = await createCredential("kept-name", PREVIOUS);
		const committed = await testRequest(`/api/v1/manage/kms/credentials/${created.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "other-name", description: "prod", revision: 1 },
		});
		expect(committed.status).toBe(200);
		expect(hidesMaterial(await committed.text(), [PREVIOUS])).toBe(true);

		const listed = await historyFor("key", created.id);
		const editId = listed.body.edits?.[0]?.id;
		const rolled = await testRequest(`/api/v1/manage/kms/edits/${editId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: 2 },
		});
		expect(rolled.status).toBe(200);
		const raw = await rolled.text();
		expect(hidesMaterial(raw, [PREVIOUS])).toBe(true);
		const body = JSON.parse(raw) as { revision: number; key: string; field_changes: unknown };
		expect(body.revision).toBe(3);
		expect(body.key).toBe("kept-name");
		expect(hasRollbackFlag(body.field_changes)).toBe(true);

		const rows = await historyCount("kms_credential", created.id);
		expect(rows.length).toBe(2);
		const newest = rows[0];
		expect(Number(newest?.revision)).toBe(3);
		expect(Number(newest?.revision)).toBe(Math.max(...rows.map(row => Number(row.revision))));
		expect(hasRollbackFlag(newest?.field_changes)).toBe(true);

		const stored = await storedSecret(created.id);
		expect(stored.key).toBe("kept-name");
		expect(Number(stored.revision)).toBe(3);
	});

	test("config rollback restores managed and clears the wrapped kek", async () => {
		await insertConfig();
		const committed = await commitCloudConfig(1, KEY_A);
		expect(committed.status).toBe(200);
		expect(hidesMaterial(committed.raw, [WRAPPED_SENTINEL])).toBe(true);
		expect(committed.raw.includes("wrapping_state")).toBe(false);
		expect(committed.raw.includes("kek_sha256")).toBe(false);

		const pending = await configState();
		expect(pending.source).toBe("aws-kms");
		expect(pending.status).toBe("pending");
		expect(pending.revision).toBe(2);
		expect(pending.kekBytes).toBe(Buffer.byteLength(WRAPPED_SENTINEL));

		const storedBefore = await historyCount("org_kms_config", seed.org.id);
		const snapshot = wrappingSnapshot(storedBefore[0]?.field_changes);
		expect(snapshot?.source).toBe("aws-kms");
		expect(snapshot?.status).toBe("pending");
		expect(snapshot?.kek_sha256?.length).toBe(64);

		const listed = await historyFor("config", seed.org.id);
		expect(listed.status).toBe(200);
		expect(listed.raw.includes("wrapping_state")).toBe(false);
		expect(listed.raw.includes("kek_sha256")).toBe(false);
		expect(hidesMaterial(listed.raw, [WRAPPED_SENTINEL])).toBe(true);
		const editId = listed.body.edits?.[0]?.id;
		expect(typeof editId).toBe("string");

		const rolled = await testRequest(`/api/v1/manage/kms/edits/${editId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: pending.revision },
		});
		expect(rolled.status).toBe(200);
		const raw = await rolled.text();
		expect(hidesMaterial(raw, [WRAPPED_SENTINEL])).toBe(true);
		expect(raw.includes("wrapping_state")).toBe(false);
		expect(raw.includes("kek_sha256")).toBe(false);
		const body = JSON.parse(raw) as {
			source: string;
			status: string;
			key_ref: string | null;
			region: string | null;
			revision: number;
			field_changes: unknown;
		};
		expect(body.source).toBe("managed");
		expect(body.status).toBe("active");
		expect(body.key_ref).toBeNull();
		expect(body.region).toBeNull();
		expect(body.revision).toBe(3);
		expect(hasRollbackFlag(body.field_changes)).toBe(true);

		const restored = await configState();
		expect(restored.source).toBe("managed");
		expect(restored.status).toBe("active");
		expect(restored.key_ref).toBeNull();
		expect(restored.region).toBeNull();
		expect(restored.credential_secret_id).toBeNull();
		expect(restored.revision).toBe(3);
		expect(restored.kekBytes).toBe(0);
		const storedAfter = await historyCount("org_kms_config", seed.org.id);
		expect(storedAfter.length).toBe(2);
		expect(wrappingSnapshot(storedAfter[0]?.field_changes)?.kek_sha256).toBeNull();
		expect(wrappingSnapshot(storedAfter[0]?.field_changes)?.source).toBe("managed");
	});

	test("config rollback refuses when wrapped_kek changed without a revision bump", async () => {
		await insertConfig();
		const committed = await commitCloudConfig(1, KEY_A);
		expect(committed.status).toBe(200);
		expect(hidesMaterial(committed.raw, [WRAPPED_SENTINEL])).toBe(true);
		const before = await configState();
		const replacement = Buffer.from("OTHER_WRAPPED_BLOB_NOT_THE_SENTINEL");
		const db = await getDB();
		await db
			.updateTable("org_kms_config")
			.set({ wrapped_kek: replacement, updated_at: new Date() })
			.where("org_id", "=", seed.org.id)
			.execute();

		const listed = await historyFor("config", seed.org.id);
		const editId = listed.body.edits?.[0]?.id;
		const rolled = await testRequest(`/api/v1/manage/kms/edits/${editId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: before.revision },
		});
		expect(rolled.status).toBe(409);
		const raw = await rolled.text();
		expect(hidesMaterial(raw, [WRAPPED_SENTINEL, replacement.toString("utf8")])).toBe(true);
		expect(JSON.parse(raw).code).toBe("KMS_EDIT_CONFLICT");

		const after = await configState();
		expect(after.source).toBe("aws-kms");
		expect(after.status).toBe(before.status);
		expect(after.revision).toBe(before.revision);
		expect(after.kekBytes).toBe(replacement.length);
		expect((await historyCount("org_kms_config", seed.org.id)).length).toBe(1);
	});

	test("config rollback refuses an active rewrap job", async () => {
		await insertConfig();
		const committed = await commitCloudConfig(1, KEY_A);
		expect(committed.status).toBe(200);
		expect(hidesMaterial(committed.raw, [WRAPPED_SENTINEL])).toBe(true);
		const before = await configState();
		const db = await getDB();
		await db
			.insertInto("org_kms_rewrap_job")
			.values({
				id: randomUUID(),
				org_id: seed.org.id,
				app_id: null,
				kind: "dek_rewrap",
				status: "pending",
				progress: { target: "TENANT_KEK" },
				error_message: null,
				created_by: seed.masterUser.id,
				created_at: new Date(),
				updated_at: new Date(),
			})
			.execute();

		const listed = await historyFor("config", seed.org.id);
		const editId = listed.body.edits?.[0]?.id;
		const rolled = await testRequest(`/api/v1/manage/kms/edits/${editId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: before.revision },
		});
		expect(rolled.status).toBe(409);
		const raw = await rolled.text();
		expect(hidesMaterial(raw, [WRAPPED_SENTINEL])).toBe(true);
		const body = JSON.parse(raw) as { code: string; current?: unknown };
		expect(body.code).toBe("KMS_JOB_IN_PROGRESS");
		expect(body.current).toBeUndefined();

		const after = await configState();
		expect(after.source).toBe("aws-kms");
		expect(after.status).toBe(before.status);
		expect(after.revision).toBe(before.revision);
		expect(after.kekBytes).toBe(before.kekBytes);
		expect((await historyCount("org_kms_config", seed.org.id)).length).toBe(1);
	});

	test("config rollback refuses a finished attach that left revision unchanged", async () => {
		await insertConfig({ wrapped: false });
		const credential = await createCredential(
			"aws-cmk",
			JSON.stringify({ access_key_id: "AKIATEST", secret_access_key: "secret" }),
		);
		const first = await commitCloudConfig(1, KEY_A, credential.id);
		expect(first.status).toBe(200);
		expect(hidesMaterial(first.raw, [WRAPPED_SENTINEL])).toBe(true);
		const second = await commitCloudConfig(2, KEY_B, credential.id);
		expect(second.status).toBe(200);
		expect(hidesMaterial(second.raw, [WRAPPED_SENTINEL])).toBe(true);

		const pending = await configState();
		expect(pending.source).toBe("aws-kms");
		expect(pending.status).toBe("pending");
		expect(pending.key_ref).toBe(KEY_B);
		expect(pending.revision).toBe(3);
		expect(pending.kekBytes).toBe(0);

		const listed = await historyFor("config", seed.org.id);
		expect(listed.raw.includes("wrapping_state")).toBe(false);
		expect(listed.body.edits?.length).toBe(2);
		const latestId = listed.body.edits?.[0]?.id;
		const oldestId = listed.body.edits?.[1]?.id;
		expect(Number(listed.body.edits?.[0]?.revision)).toBe(3);

		registerCmkTenantWrappingProvider();
		CmkCloudProvider.setTestAdapter(createTestCloudAdapter());
		setMockKmsTenantRewrap({
			supports: true,
			setWrapping: async () => undefined,
			rewrap: async () => undefined,
		});

		const attached = await testRequest("/api/v1/manage/kms/attach", {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(attached.status).toBe(202);
		expect(hidesMaterial(await attached.text(), [WRAPPED_SENTINEL])).toBe(true);
		const rotating = await configState();
		expect(rotating.status).toBe("rotating");
		expect(rotating.source).toBe("aws-kms");
		expect(rotating.revision).toBe(pending.revision);
		expect(rotating.kekBytes > 0).toBe(true);

		const duringJob = await testRequest(`/api/v1/manage/kms/edits/${latestId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: rotating.revision },
		});
		expect(duringJob.status).toBe(409);
		const duringRaw = await duringJob.text();
		expect(hidesMaterial(duringRaw, [WRAPPED_SENTINEL])).toBe(true);
		expect(JSON.parse(duringRaw).code).toBe("KMS_JOB_IN_PROGRESS");
		expect((await configState()).revision).toBe(pending.revision);
		expect((await configState()).status).toBe("rotating");

		await CmkRewrapWorker.processPendingJobs();
		const active = await configState();
		expect(active.status).toBe("active");
		expect(active.source).toBe("aws-kms");
		expect(active.key_ref).toBe(KEY_B);
		expect(active.revision).toBe(pending.revision);
		expect(active.kekBytes > 0).toBe(true);

		const historyBefore = await historyCount("org_kms_config", seed.org.id);
		for (const editId of [latestId, oldestId]) {
			const rolled = await testRequest(`/api/v1/manage/kms/edits/${editId}/rollback`, {
				method: "POST",
				token: seed.masterUser.token,
				body: { revision: active.revision },
			});
			expect(rolled.status).toBe(409);
			const raw = await rolled.text();
			expect(hidesMaterial(raw, [WRAPPED_SENTINEL])).toBe(true);
			expect(JSON.parse(raw).code).toBe("KMS_EDIT_CONFLICT");
		}

		const after = await configState();
		expect(after.key_ref).toBe(KEY_B);
		expect(after.source).toBe("aws-kms");
		expect(after.status).toBe("active");
		expect(after.revision).toBe(pending.revision);
		expect(after.kekBytes).toBe(active.kekBytes);
		expect((await historyCount("org_kms_config", seed.org.id)).length).toBe(historyBefore.length);
	});

	test("legacy config history without a wrapping snapshot cannot roll back an attached row", async () => {
		const db = await getDB();
		const now = new Date();
		await db
			.insertInto("org_kms_config")
			.values({
				org_id: seed.org.id,
				source: "aws-kms",
				status: "active",
				key_ref: KEY_A,
				region: REGION,
				credential_secret_id: null,
				wrapped_kek: Buffer.from(WRAPPED_SENTINEL),
				kek_version: 1,
				last_verified_at: null,
				last_error: null,
				revision: 2,
				created_at: now,
				updated_at: now,
			})
			.execute();
		const editId = randomUUID();
		await db
			.insertInto("kms_edit_revision")
			.values({
				id: editId,
				org_id: seed.org.id,
				resource_type: "org_kms_config",
				resource_id: seed.org.id,
				revision: 2,
				actor_id: seed.masterUser.id,
				field_changes: sql`${JSON.stringify([{ field: "region", before: REGION, after: "eu-west-1" }])}::jsonb`,
				sealed_envelope: null,
				created_at: now,
			})
			.execute();

		const rolled = await testRequest(`/api/v1/manage/kms/edits/${editId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: 2 },
		});
		expect(rolled.status).toBe(409);
		expect(JSON.parse(await rolled.text()).code).toBe("KMS_EDIT_CONFLICT");
		const after = await configState();
		expect(after.source).toBe("aws-kms");
		expect(after.status).toBe("active");
		expect(after.region).toBe(REGION);
		expect(after.revision).toBe(2);
		expect(after.kekBytes).toBe(Buffer.byteLength(WRAPPED_SENTINEL));
		expect((await historyCount("org_kms_config", seed.org.id)).length).toBe(1);
	});

	test("plus can roll back an org secret without the kms feature", async () => {
		OrgFeatureGrantService.setTestOverrides({ grant: plusGrant(seed.org.id) });
		const created = await createOrgSecret("github-app");
		const named = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "github-app-renamed", description: "prod", revision: 1 },
		});
		expect(named.status).toBe(200);
		expect(hidesMaterial(await named.text(), [PREVIOUS, NEXT])).toBe(true);

		const nameHistory = await secretHistory(created.id);
		expect(nameHistory.status).toBe(200);
		expect(nameHistory.body.edits?.[0]?.restores_value).toBe(false);
		const nameEditId = nameHistory.body.edits?.[0]?.id;
		const nameRolled = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/edits/${nameEditId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: 2 },
		});
		expect(nameRolled.status).toBe(200);
		const nameRaw = await nameRolled.text();
		expect(hidesMaterial(nameRaw, [PREVIOUS, NEXT])).toBe(true);
		const nameBody = JSON.parse(nameRaw) as { key: string; revision: number; field_changes: unknown };
		expect(nameBody.key).toBe("github-app");
		expect(nameBody.revision).toBe(3);
		expect(hasRollbackFlag(nameBody.field_changes)).toBe(true);

		const valued = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "github-app", description: "prod", value: NEXT, revision: 3 },
		});
		expect(valued.status).toBe(200);
		expect(hidesMaterial(await valued.text(), [PREVIOUS, NEXT])).toBe(true);
		const valueHistory = await secretHistory(created.id);
		expect(valueHistory.status).toBe(200);
		expect(hidesMaterial(valueHistory.raw, [PREVIOUS, NEXT])).toBe(true);
		expect(valueHistory.body.edits?.[0]?.restores_value).toBe(true);
		expect(hasOwn(valueHistory.body, "sealed_envelope")).toBe(false);
		const valueEditId = valueHistory.body.edits?.[0]?.id;

		const blocked = await historyFor("secret", created.id);
		expect(blocked.status).toBe(403);
		expect(JSON.parse(blocked.raw).code).toBe("FEATURE_FLAG_DISABLED");

		const rolled = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/edits/${valueEditId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: 4 },
		});
		expect(rolled.status).toBe(200);
		const rolledRaw = await rolled.text();
		expect(hidesMaterial(rolledRaw, [PREVIOUS, NEXT])).toBe(true);
		const rolledBody = JSON.parse(rolledRaw) as { revision: number; key: string };
		expect(rolledBody.revision).toBe(5);
		expect(rolledBody.key).toBe("github-app");
		const plaintext = await EnterpriseIntegrationService.readOrgSecretValue(seed.org.id, "github-app");
		expect(digest(plaintext)).toBe(digest(PREVIOUS));
		expect(digest(plaintext) === digest(NEXT)).toBe(false);
	});

	test("plus cannot roll a config edit back through the secret route", async () => {
		await insertConfig();
		const committed = await commitCloudConfig(1, KEY_A);
		expect(committed.status).toBe(200);
		expect(hidesMaterial(committed.raw, [WRAPPED_SENTINEL])).toBe(true);
		const listed = await historyFor("config", seed.org.id);
		const editId = listed.body.edits?.[0]?.id;
		const before = await configState();
		const secret = await createOrgSecret("github-app");
		OrgFeatureGrantService.setTestOverrides({ grant: plusGrant(seed.org.id) });

		const viaSecret = await testRequest(`/api/v1/manage/enterprise/org-secrets/${secret.id}/edits/${editId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: before.revision },
		});
		expect(viaSecret.status).toBe(404);
		expect((await viaSecret.json()).code).toBe("NOT_FOUND");

		const viaKms = await testRequest(`/api/v1/manage/kms/edits/${editId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: before.revision },
		});
		expect(viaKms.status).toBe(403);
		expect((await viaKms.json()).code).toBe("FEATURE_FLAG_DISABLED");

		const after = await configState();
		expect(after.revision).toBe(before.revision);
		expect(after.source).toBe(before.source);
		expect(after.kekBytes).toBe(before.kekBytes);
	});

	test("a caller without can_manage_org_settings cannot read or roll back history", async () => {
		await insertConfig();
		const committed = await commitCloudConfig(1, KEY_A);
		expect(committed.status).toBe(200);
		expect(hidesMaterial(committed.raw, [WRAPPED_SENTINEL])).toBe(true);
		const listed = await historyFor("config", seed.org.id);
		const editId = listed.body.edits?.[0]?.id;
		const before = await configState();
		const viewer = await seedUser(seed.org.id, seed.roles.viewer.id);
		setupUserOrgTuples(viewer.id, seed.org.id, { can_view: true });

		const kmsList = await testRequest("/api/v1/manage/kms/edits", {
			token: viewer.token,
			query: { resource: "config", id: seed.org.id },
		});
		expect(kmsList.status).toBe(403);
		const kmsRollback = await testRequest(`/api/v1/manage/kms/edits/${editId}/rollback`, {
			method: "POST",
			token: viewer.token,
			body: { revision: before.revision },
		});
		expect(kmsRollback.status).toBe(403);

		const secret = await createOrgSecret("github-app");
		const secretCommit = await testRequest(`/api/v1/manage/enterprise/org-secrets/${secret.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "renamed-secret", description: "prod", revision: 1 },
		});
		expect(secretCommit.status).toBe(200);
		expect(hidesMaterial(await secretCommit.text(), [PREVIOUS, NEXT])).toBe(true);
		const secretListed = await secretHistory(secret.id);
		const secretEditId = secretListed.body.edits?.[0]?.id;
		const secretList = await testRequest(`/api/v1/manage/enterprise/org-secrets/${secret.id}/edits`, {
			token: viewer.token,
		});
		expect(secretList.status).toBe(403);
		const secretRollback = await testRequest(
			`/api/v1/manage/enterprise/org-secrets/${secret.id}/edits/${secretEditId}/rollback`,
			{
				method: "POST",
				token: viewer.token,
				body: { revision: 2 },
			},
		);
		expect(secretRollback.status).toBe(403);

		const after = await configState();
		expect(after.revision).toBe(before.revision);
		expect(after.source).toBe(before.source);
		const stored = await storedSecret(secret.id);
		expect(stored.key).toBe("renamed-secret");
		expect(Number(stored.revision)).toBe(2);
	});

	test("another organization cannot read or roll back this history", async () => {
		const secret = await createOrgSecret("github-app");
		const committed = await testRequest(`/api/v1/manage/enterprise/org-secrets/${secret.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "renamed-secret", description: "prod", value: NEXT, revision: 1 },
		});
		expect(committed.status).toBe(200);
		expect(hidesMaterial(await committed.text(), [PREVIOUS, NEXT])).toBe(true);
		const listed = await secretHistory(secret.id);
		const editId = listed.body.edits?.[0]?.id;
		const before = await storedSecret(secret.id);

		await insertConfig();
		const configCommit = await commitCloudConfig(1, KEY_A);
		expect(configCommit.status).toBe(200);
		expect(hidesMaterial(configCommit.raw, [WRAPPED_SENTINEL])).toBe(true);
		const configListed = await historyFor("config", seed.org.id);
		const configEditId = configListed.body.edits?.[0]?.id;
		const configBefore = await configState();

		const other = await seedOrg();
		setupUserOrgTuples(other.masterUser.id, other.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});

		const foreignList = await testRequest(`/api/v1/manage/enterprise/org-secrets/${secret.id}/edits`, {
			token: other.masterUser.token,
		});
		expect(foreignList.status).toBe(404);
		expect((await foreignList.json()).code).toBe("NOT_FOUND");
		const foreignRollback = await testRequest(
			`/api/v1/manage/enterprise/org-secrets/${secret.id}/edits/${editId}/rollback`,
			{
				method: "POST",
				token: other.masterUser.token,
				body: { revision: Number(before.revision) },
			},
		);
		expect(foreignRollback.status).toBe(404);
		expect((await foreignRollback.json()).code).toBe("NOT_FOUND");
		const foreignConfig = await testRequest(`/api/v1/manage/kms/edits/${configEditId}/rollback`, {
			method: "POST",
			token: other.masterUser.token,
			body: { revision: configBefore.revision },
		});
		expect(foreignConfig.status).toBe(404);

		const after = await storedSecret(secret.id);
		expect(after.key).toBe(before.key);
		expect(digest(after.value)).toBe(digest(before.value));
		expect(Number(after.revision)).toBe(Number(before.revision));
		const configAfter = await configState();
		expect(configAfter.revision).toBe(configBefore.revision);
		expect(configAfter.source).toBe(configBefore.source);
		expect(configAfter.kekBytes).toBe(configBefore.kekBytes);
	});

	test("an unsealed history envelope is refused", async () => {
		const created = await createOrgSecret("github-app");
		const committed = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "github-app", description: "prod", value: NEXT, revision: 1 },
		});
		expect(committed.status).toBe(200);
		expect(hidesMaterial(await committed.text(), [PREVIOUS, NEXT])).toBe(true);
		const before = await storedSecret(created.id);
		const listed = await secretHistory(created.id);
		const editId = listed.body.edits?.[0]?.id;
		const db = await getDB();
		await db
			.updateTable("kms_edit_revision")
			.set({ sealed_envelope: Buffer.from("plaintext-secret") })
			.where("id", "=", editId ?? "")
			.execute();

		const rolled = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/edits/${editId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: Number(before.revision) },
		});
		expect(rolled.status).toBe(422);
		const raw = await rolled.text();
		expect(hidesMaterial(raw, [PREVIOUS, NEXT, "plaintext-secret"])).toBe(true);
		expect(JSON.parse(raw).code).toBe("KMS_EDIT_INVALID");
		const after = await storedSecret(created.id);
		expect(digest(after.value)).toBe(digest(before.value));
		expect(Number(after.revision)).toBe(Number(before.revision));
		expect((await historyCount("org_secret", created.id)).length).toBe(1);

		const credential = await createCredential("aws-prod", PREVIOUS);
		const credCommit = await testRequest(`/api/v1/manage/kms/credentials/${credential.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "aws-prod", description: "prod", value: NEXT, revision: 1 },
		});
		expect(credCommit.status).toBe(200);
		expect(hidesMaterial(await credCommit.text(), [PREVIOUS, NEXT])).toBe(true);
		const credBefore = await storedSecret(credential.id);
		const credHistory = await historyFor("key", credential.id);
		const credEditId = credHistory.body.edits?.[0]?.id;
		await db
			.updateTable("kms_edit_revision")
			.set({ sealed_envelope: Buffer.from("plaintext-secret") })
			.where("id", "=", credEditId ?? "")
			.execute();
		const credRolled = await testRequest(`/api/v1/manage/kms/edits/${credEditId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: Number(credBefore.revision) },
		});
		expect(credRolled.status).toBe(422);
		expect(JSON.parse(await credRolled.text()).code).toBe("KMS_EDIT_INVALID");
		const credAfter = await storedSecret(credential.id);
		expect(digest(credAfter.value)).toBe(digest(credBefore.value));
		const plaintext = await CmkCredentialService.decryptValue(seed.org.id, credential.id);
		expect(digest(plaintext)).toBe(digest(NEXT));
	});

	test("history list returns at most 100 revisions", async () => {
		await insertConfig();
		const db = await getDB();
		const now = Date.UTC(2026, 0, 1);
		await db
			.insertInto("kms_edit_revision")
			.values(
				Array.from({ length: 101 }, (_, index) => ({
					id: randomUUID(),
					org_id: seed.org.id,
					resource_type: "org_kms_config",
					resource_id: seed.org.id,
					revision: index + 1,
					actor_id: seed.masterUser.id,
					field_changes: sql`${JSON.stringify([{ field: "region", before: null, after: REGION }])}::jsonb`,
					sealed_envelope: null,
					created_at: new Date(now + index * 1000),
				})),
			)
			.execute();

		const listed = await historyFor("config", seed.org.id);
		expect(listed.status).toBe(200);
		expect(listed.body.edits?.length).toBe(100);
		expect(listed.raw.includes("wrapping_state")).toBe(false);
		expect(Number(listed.body.edits?.[0]?.revision)).toBe(101);
	});

	test("attached config rollback refuses a region change", async () => {
		const db = await getDB();
		const now = new Date();
		const kek = Buffer.from(WRAPPED_SENTINEL);
		const kekSha = createHash("sha256").update(kek).digest("hex");
		await db
			.insertInto("org_kms_config")
			.values({
				org_id: seed.org.id,
				source: "aws-kms",
				status: "active",
				key_ref: KEY_A,
				region: REGION,
				credential_secret_id: null,
				wrapped_kek: kek,
				kek_version: 1,
				last_verified_at: null,
				last_error: null,
				revision: 2,
				created_at: now,
				updated_at: now,
			})
			.execute();
		const editId = randomUUID();
		await db
			.insertInto("kms_edit_revision")
			.values({
				id: editId,
				org_id: seed.org.id,
				resource_type: "org_kms_config",
				resource_id: seed.org.id,
				revision: 2,
				actor_id: seed.masterUser.id,
				field_changes: sql`${JSON.stringify([
					{ field: "region", before: "eu-west-1", after: REGION },
					{ field: "wrapping_state", source: "aws-kms", status: "active", kek_sha256: kekSha },
				])}::jsonb`,
				sealed_envelope: null,
				created_at: now,
			})
			.execute();

		const rolled = await testRequest(`/api/v1/manage/kms/edits/${editId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: 2 },
		});
		expect(rolled.status).toBe(409);
		const raw = await rolled.text();
		expect(hidesMaterial(raw, [WRAPPED_SENTINEL, kekSha])).toBe(true);
		expect(JSON.parse(raw).code).toBe("KMS_EDIT_CONFLICT");
		const after = await configState();
		expect(after.region).toBe(REGION);
		expect(after.revision).toBe(2);
		expect(after.kekBytes).toBe(kek.length);
		expect((await historyCount("org_kms_config", seed.org.id)).length).toBe(1);
	});

	test("restoring managed clears cloud fields the history row does not mention", async () => {
		const credential = await createCredential(
			"aws-cmk",
			JSON.stringify({ access_key_id: "AKIATEST", secret_access_key: "secret" }),
		);
		const db = await getDB();
		const now = new Date();
		await db
			.insertInto("org_kms_config")
			.values({
				org_id: seed.org.id,
				source: "aws-kms",
				status: "pending",
				key_ref: KEY_A,
				region: REGION,
				credential_secret_id: credential.id,
				wrapped_kek: null,
				kek_version: 1,
				last_verified_at: null,
				last_error: null,
				revision: 2,
				created_at: now,
				updated_at: now,
			})
			.execute();
		const editId = randomUUID();
		await db
			.insertInto("kms_edit_revision")
			.values({
				id: editId,
				org_id: seed.org.id,
				resource_type: "org_kms_config",
				resource_id: seed.org.id,
				revision: 2,
				actor_id: seed.masterUser.id,
				field_changes: sql`${JSON.stringify([
					{ field: "source", before: "managed", after: "aws-kms" },
					{ field: "wrapping_state", source: "aws-kms", status: "pending", kek_sha256: null },
				])}::jsonb`,
				sealed_envelope: null,
				created_at: now,
			})
			.execute();

		const rolled = await testRequest(`/api/v1/manage/kms/edits/${editId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: 2 },
		});
		expect(rolled.status).toBe(200);
		const raw = await rolled.text();
		expect(hidesMaterial(raw, [WRAPPED_SENTINEL])).toBe(true);
		expect(raw.includes("wrapping_state")).toBe(false);
		const after = await configState();
		expect(after.source).toBe("managed");
		expect(after.status).toBe("pending");
		expect(after.key_ref).toBeNull();
		expect(after.region).toBeNull();
		expect(after.credential_secret_id).toBeNull();
		expect(after.kekBytes).toBe(0);
	});

	test("a stale config rollback does not reclaim a running rewrap job", async () => {
		const db = await getDB();
		const now = new Date();
		await db
			.insertInto("org_kms_config")
			.values({
				org_id: seed.org.id,
				source: "aws-kms",
				status: "pending",
				key_ref: KEY_A,
				region: REGION,
				credential_secret_id: null,
				wrapped_kek: null,
				kek_version: 1,
				last_verified_at: null,
				last_error: null,
				revision: 3,
				created_at: now,
				updated_at: now,
			})
			.execute();
		const editId = randomUUID();
		await db
			.insertInto("kms_edit_revision")
			.values({
				id: editId,
				org_id: seed.org.id,
				resource_type: "org_kms_config",
				resource_id: seed.org.id,
				revision: 3,
				actor_id: seed.masterUser.id,
				field_changes: sql`${JSON.stringify([{ field: "region", before: null, after: REGION }])}::jsonb`,
				sealed_envelope: null,
				created_at: now,
			})
			.execute();
		const jobId = randomUUID();
		await db
			.insertInto("org_kms_rewrap_job")
			.values({
				id: jobId,
				org_id: seed.org.id,
				app_id: null,
				kind: "dek_rewrap",
				status: "running",
				progress: { target: "TENANT_KEK" },
				error_message: null,
				created_by: seed.masterUser.id,
				created_at: new Date(Date.now() - 3 * 60 * 60 * 1000),
				updated_at: new Date(Date.now() - 3 * 60 * 60 * 1000),
			})
			.execute();

		const rolled = await testRequest(`/api/v1/manage/kms/edits/${editId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: 1 },
		});
		expect(rolled.status).toBe(409);
		expect(JSON.parse(await rolled.text()).code).toBe("KMS_EDIT_CONFLICT");
		const job = await db
			.selectFrom("org_kms_rewrap_job")
			.select("status")
			.where("id", "=", jobId)
			.executeTakeFirst();
		expect(job?.status).toBe("running");
		expect((await configState()).revision).toBe(3);
	});

	test("kms history cannot list or roll back an org secret without integrations", async () => {
		await insertConfig();
		const committed = await commitCloudConfig(1, KEY_A);
		expect(committed.status).toBe(200);
		const created = await createOrgSecret("github-app");
		const named = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "github-app-renamed", description: "prod", revision: 1 },
		});
		expect(named.status).toBe(200);
		const listed = await secretHistory(created.id);
		const editId = listed.body.edits?.[0]?.id;
		const stamp = "2026-12-18T00:00:00.000Z";
		OrgFeatureGrantService.setTestOverrides({
			grant: {
				org_id: seed.org.id,
				plan: "developer",
				features: ["kms"],
				limits: null,
				overlay_features: [],
				source: "seed",
				updated_by: "test",
				created_at: stamp,
				updated_at: stamp,
			},
		});

		const secretList = await historyFor("secret", created.id);
		expect(secretList.status).toBe(403);
		expect(JSON.parse(secretList.raw).code).toBe("FEATURE_FLAG_DISABLED");
		const blocked = await testRequest(`/api/v1/manage/kms/edits/${editId}/rollback`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: 2 },
		});
		expect(blocked.status).toBe(403);
		expect(JSON.parse(await blocked.text()).code).toBe("FEATURE_FLAG_DISABLED");
		const db = await getDB();
		const secret = await db
			.selectFrom("org_secret")
			.select(["key", "revision"])
			.where("id", "=", created.id)
			.executeTakeFirst();
		expect(secret?.key).toBe("github-app-renamed");
		expect(Number(secret?.revision)).toBe(2);
		const configList = await historyFor("config", seed.org.id);
		expect(configList.status).toBe(200);

		OrgFeatureGrantService.setTestOverrides({
			grant: {
				org_id: seed.org.id,
				plan: "developer",
				features: ["kms", "integrations"],
				limits: null,
				overlay_features: [],
				source: "seed",
				updated_by: "test",
				created_at: stamp,
				updated_at: stamp,
			},
		});
		const allowed = await historyFor("secret", created.id);
		expect(allowed.status).toBe(200);
		expect(allowed.body.edits?.[0]?.id).toBe(editId);
	});

	test("a non-uuid rollback id is rejected before it reaches the database", async () => {
		await insertConfig();
		const before = await configState();
		const rolled = await testRequest("/api/v1/manage/kms/edits/not-an-edit-id/rollback", {
			method: "POST",
			token: seed.masterUser.token,
			body: { revision: before.revision },
		});
		expect(rolled.status).toBe(400);
		expect((await configState()).revision).toBe(before.revision);

		const secret = await createOrgSecret("github-app");
		const secretRolled = await testRequest(
			`/api/v1/manage/enterprise/org-secrets/${secret.id}/edits/not-an-edit-id/rollback`,
			{
				method: "POST",
				token: seed.masterUser.token,
				body: { revision: 1 },
			},
		);
		expect(secretRolled.status).toBe(400);
	});
});
