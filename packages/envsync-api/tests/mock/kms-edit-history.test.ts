import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { CmkCredentialService } from "envsync-enterprise/services/cmk-credential.service.ts";
import { CmkRewrapWorker } from "envsync-enterprise/services/cmk-rewrap.worker.ts";
import { CmkService } from "envsync-enterprise/services/cmk.service.ts";

import { EditionPolicyService } from "@/services/edition-policy.service";

import { cleanupDB, getDB, seedOrg, type SeedOrgResult } from "../helpers/db";
import { resetFGA, setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";

const WRAPPED_SENTINEL = "SENTINEL_WRAPPED_KEK_NOT_A_KEY";
const PREVIOUS = "SENTINEL_KMS_HISTORY_PREVIOUS";
const NEXT = "SENTINEL_KMS_HISTORY_NEXT";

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

async function insertConfig() {
	const db = await getDB();
	await db
		.insertInto("org_kms_config")
		.values({
			org_id: seed.org.id,
			source: "managed",
			status: "active",
			key_ref: null,
			region: null,
			credential_secret_id: null,
			wrapped_kek: Buffer.from(WRAPPED_SENTINEL),
			kek_version: 1,
			last_verified_at: null,
			last_error: null,
			revision: 1,
			created_at: new Date(),
			updated_at: new Date(),
		})
		.execute();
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
});
