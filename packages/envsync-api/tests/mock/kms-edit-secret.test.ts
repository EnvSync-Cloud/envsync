import { createHash, randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "kysely";

import { CmkRewrapWorker } from "envsync-enterprise/services/cmk-rewrap.worker.ts";
import { CmkService } from "envsync-enterprise/services/cmk.service.ts";
import { KmsEditHistoryService, setBeforeOrgSecretNameCheck } from "envsync-enterprise/services/kms-edit.service.ts";
import { isSealedString, openStringCredential } from "envsync-enterprise/services/credential-envelope.ts";
import { EnterpriseIntegrationService } from "envsync-enterprise/services/enterprise-integration.service.ts";

import { EditionPolicyService } from "@/services/edition-policy.service";

import { cleanupDB, getDB, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { resetFGA, setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";

const ORIGINAL = "org-secret-preview-plaintext";
const SENTINEL = "SENTINEL_ORG_SECRET_VALUE";
const LEGACY = "legacy-org-secret-plaintext";

let seed: SeedOrgResult;

function assertPublicPayload(raw: string) {
	const leaked =
		raw.includes(SENTINEL) ||
		raw.includes(ORIGINAL) ||
		raw.includes(LEGACY) ||
		raw.includes(Buffer.from(SENTINEL).toString("base64")) ||
		raw.includes(Buffer.from(ORIGINAL).toString("base64")) ||
		raw.includes(Buffer.from(LEGACY).toString("base64")) ||
		raw.includes("sealed_envelope") ||
		raw.includes("ciphertext") ||
		raw.includes("key_version_id");
	expect(leaked).toBe(false);
}

function sha256(value: string): string {
	return createHash("sha256").update(value).digest("hex");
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

function envelopeText(value: unknown): string | null {
	if (value == null) return null;
	return Buffer.from(value as Uint8Array).toString("utf8");
}

async function digestSealed(secretId: string, stored: string): Promise<string> {
	const opened = await openStringCredential(
		seed.org.id,
		`org:${seed.org.id}:integration-secret:${secretId}`,
		stored,
	);
	return sha256(opened);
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

async function createSecret(key = "github-app", description: string | null = "prod") {
	const res = await testRequest("/api/v1/manage/enterprise/org-secrets", {
		method: "POST",
		token: seed.masterUser.token,
		body: { key, value: ORIGINAL, description },
	});
	expect(res.status).toBe(201);
	const raw = await res.text();
	assertPublicPayload(raw);
	const body = JSON.parse(raw) as { id: string; key: string };
	expect(body).not.toHaveProperty("value");
	expect(body.key).toBe(key);
	return body;
}

async function storedRow(id: string) {
	const db = await getDB();
	return db
		.selectFrom("org_secret")
		.select(["key", "description", "value", "revision", "metadata"])
		.where("id", "=", id)
		.executeTakeFirstOrThrow();
}

async function historyRows() {
	const db = await getDB();
	return db
		.selectFrom("kms_edit_revision")
		.select(["resource_type", "resource_id", "revision", "field_changes", "sealed_envelope"])
		.where("org_id", "=", seed.org.id)
		.where("resource_type", "=", "org_secret")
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
	setBeforeOrgSecretNameCheck(null);
	CmkRewrapWorker.stop();
	CmkService.clearKekCache();
	EditionPolicyService.clearTestOverrides();
});

describe("Org secret edit lane", () => {
	test("concurrent restores cannot give two secrets the same name", async () => {
		const alpha = await createSecret("alpha");
		const beta = await createSecret("beta");
		const db = await getDB();
		const now = new Date();
		const editA = randomUUID();
		const editB = randomUUID();
		await db
			.insertInto("kms_edit_revision")
			.values([
				{
					id: editA,
					org_id: seed.org.id,
					resource_type: "org_secret",
					resource_id: alpha.id,
					revision: 1,
					actor_id: seed.masterUser.id,
					field_changes: sql`${JSON.stringify([{ field: "name", before: "shared-name", after: "alpha" }])}::jsonb`,
					sealed_envelope: null,
					created_at: now,
				},
				{
					id: editB,
					org_id: seed.org.id,
					resource_type: "org_secret",
					resource_id: beta.id,
					revision: 1,
					actor_id: seed.masterUser.id,
					field_changes: sql`${JSON.stringify([{ field: "name", before: "shared-name", after: "beta" }])}::jsonb`,
					sealed_envelope: null,
					created_at: now,
				},
			])
			.execute();

		let releaseFirst: () => void = () => {};
		const holdFirst = new Promise<void>(resolve => {
			releaseFirst = resolve;
		});
		let paused = false;
		setBeforeOrgSecretNameCheck(async () => {
			if (paused) return;
			paused = true;
			await holdFirst;
		});

		const pending = Promise.allSettled([
			KmsEditHistoryService.rollback(seed.org.id, seed.masterUser.id, editA, 1),
			KmsEditHistoryService.rollback(seed.org.id, seed.masterUser.id, editB, 1),
		]);
		const started = Date.now();
		for (;;) {
			const found = await sql<{ n: number }>`
				SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
			`.execute(db);
			if (Number(found.rows[0]?.n ?? 0) >= 1) break;
			if (Date.now() - started > 5000) {
				releaseFirst();
				await pending;
				throw new Error("second restore did not wait on the name lock");
			}
			await Bun.sleep(20);
		}
		releaseFirst();
		const settled = await pending;
		const codes = settled.map(item => (
			item.status === "fulfilled" ? "ok" : (item.reason as { code?: string }).code
		));
		expect(codes.filter(code => code === "ok")).toHaveLength(1);
		expect(codes.filter(code => code === "ORG_SECRET_KEY_CONFLICT")).toHaveLength(1);
		const named = await db
			.selectFrom("org_secret")
			.select("id")
			.where("org_id", "=", seed.org.id)
			.where("key", "=", "shared-name")
			.execute();
		expect(named).toHaveLength(1);
	});

	test("secret preview hides the value", async () => {
		const created = await createSecret("github-app", "prod");
		const before = await storedRow(created.id);

		const res = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/preview`, {
			method: "POST",
			token: seed.masterUser.token,
			body: {
				name: "github-app-renamed",
				description: "prod",
				value: SENTINEL,
			},
		});
		expect(res.status).toBe(200);
		const raw = await res.text();
		assertPublicPayload(raw);
		const body = JSON.parse(raw) as {
			revision: number;
			before: { key: string };
			after: { key: string };
			diff: Array<{ field: string; before: string | null; after: string | null }>;
			value_change: string;
			validation_code: string | null;
		};
		expect(body.revision).toBe(Number(before.revision));
		expect(body.value_change).toBe("value changed");
		expect(body.before.key).toBe("github-app");
		expect(body.after.key).toBe("github-app-renamed");
		expect(body.diff).toEqual([{ field: "name", before: "github-app", after: "github-app-renamed" }]);
		expect(body.validation_code).toBeNull();
		expect(hasOwn(body, "value")).toBe(false);
		expect(hasOwn(body, "sealed_envelope")).toBe(false);
		expect(raw.includes("value changed")).toBe(true);

		const after = await storedRow(created.id);
		expect(after.key).toBe(before.key);
		expect(after.value).toBe(before.value);
		expect(Number(after.revision)).toBe(Number(before.revision));
		expect(after.value.includes(SENTINEL)).toBe(false);
		expect(await historyRows()).toHaveLength(0);
	});

	test("secret commit omits the envelope", async () => {
		const created = await createSecret("github-app", "prod");
		const before = await storedRow(created.id);
		const revision = Number(before.revision);

		const committed = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: {
				name: "github-app",
				description: "prod",
				value: SENTINEL,
				revision,
			},
		});
		expect(committed.status).toBe(200);
		const raw = await committed.text();
		assertPublicPayload(raw);
		const body = JSON.parse(raw) as { key: string; revision: number; value_change: string };
		expect(body.value_change).toBe("value changed");
		expect(body.key).toBe("github-app");
		expect(body.revision).toBe(revision + 1);
		expect(hasOwn(body, "value")).toBe(false);
		expect(hasOwn(body, "sealed_envelope")).toBe(false);
		expect(raw.includes("value changed")).toBe(true);

		const stored = await storedRow(created.id);
		expect(stored.key).toBe("github-app");
		expect(Number(stored.revision)).toBe(revision + 1);
		expect(stored.value.includes(SENTINEL)).toBe(false);
		expect(stored.value.includes(ORIGINAL)).toBe(false);
		expect(stored.value).not.toBe(before.value);

		const history = await historyRows();
		expect(history).toHaveLength(1);
		expect(history[0]?.resource_id).toBe(created.id);
		expect(Number(history[0]?.revision)).toBe(revision + 1);
		const sealed = history[0]?.sealed_envelope;
		expect(sealed).toBeTruthy();
		const sealedText = Buffer.from(sealed as Uint8Array).toString("utf8");
		expect(sealedText).toBe(before.value);
		expect(sealedText.includes(SENTINEL)).toBe(false);
		expect(sealedText.includes(ORIGINAL)).toBe(false);
		expect(sealedText.includes("ciphertext")).toBe(true);

		const plaintext = await EnterpriseIntegrationService.readOrgSecretValue(seed.org.id, "github-app");
		expect(createHash("sha256").update(plaintext).digest("hex")).toBe(
			createHash("sha256").update(SENTINEL).digest("hex"),
		);

		const listed = await testRequest("/api/v1/manage/enterprise/org-secrets", {
			token: seed.masterUser.token,
		});
		expect(listed.status).toBe(200);
		const listedRaw = await listed.text();
		assertPublicPayload(listedRaw);
		const rows = JSON.parse(listedRaw) as Array<Record<string, unknown>>;
		const row = rows.find(item => item.id === created.id);
		expect(row).toBeDefined();
		expect(Object.hasOwn(row as object, "value")).toBe(false);
		expect(Object.hasOwn(row as object, "sealed_envelope")).toBe(false);
	});

	test("secret name and conflict", async () => {
		const created = await createSecret("original-name", "prod");
		const before = await storedRow(created.id);
		const revision = Number(before.revision);

		const stale = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "should-not-apply", description: "prod", revision: 0 },
		});
		expect(stale.status).toBe(409);
		const staleRaw = await stale.text();
		assertPublicPayload(staleRaw);
		const conflict = JSON.parse(staleRaw) as { code: string; current: { key: string; revision: number } };
		expect(conflict.code).toBe("KMS_EDIT_CONFLICT");
		expect(conflict.current.key).toBe("original-name");
		expect(conflict.current.revision).toBe(revision);
		expect(hasOwn(conflict, "value")).toBe(false);
		expect(hasOwn(conflict, "sealed_envelope")).toBe(false);

		let stored = await storedRow(created.id);
		expect(stored.key).toBe("original-name");
		expect(stored.value).toBe(before.value);
		expect(Number(stored.revision)).toBe(revision);
		expect(await historyRows()).toHaveLength(0);

		const emptyPreview = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/preview`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "" },
		});
		expect(emptyPreview.status).toBe(400);
		assertPublicPayload(await emptyPreview.text());

		const blankPreview = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/preview`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "   " },
		});
		expect(blankPreview.status).toBe(400);

		const emptyCommit = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "", revision },
		});
		expect(emptyCommit.status).toBe(400);

		stored = await storedRow(created.id);
		expect(stored.key).toBe("original-name");
		expect(stored.value).toBe(before.value);
		expect(Number(stored.revision)).toBe(revision);
		expect(await historyRows()).toHaveLength(0);
	});

	test("kms credentials are not org secrets", async () => {
		const created = await testRequest("/api/v1/manage/kms/credentials", {
			method: "POST",
			token: seed.masterUser.token,
			body: { key: "aws-prod", value: ORIGINAL, description: "prod" },
		});
		expect(created.status).toBe(201);
		const createdRaw = await created.text();
		assertPublicPayload(createdRaw);
		const credential = JSON.parse(createdRaw) as { id: string };
		const before = await storedRow(credential.id);

		const preview = await testRequest(`/api/v1/manage/enterprise/org-secrets/${credential.id}/preview`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "renamed", description: "prod", value: SENTINEL },
		});
		expect(preview.status).toBe(404);
		assertPublicPayload(await preview.text());

		const commit = await testRequest(`/api/v1/manage/enterprise/org-secrets/${credential.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "renamed", description: "prod", value: SENTINEL, revision: Number(before.revision) },
		});
		expect(commit.status).toBe(404);
		assertPublicPayload(await commit.text());

		const stored = await storedRow(credential.id);
		expect(stored.key).toBe("aws-prod");
		expect(stored.value).toBe(before.value);
		expect(Number(stored.revision)).toBe(Number(before.revision));
		expect(stored.value.includes(SENTINEL)).toBe(false);
		expect(await historyRows()).toHaveLength(0);
	});

	test("value-unchanged commit keeps the sealed secret and records the description", async () => {
		const created = await createSecret("github-app", "prod");
		const before = await storedRow(created.id);
		const revision = Number(before.revision);

		const spaced = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/preview`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "github-app", description: "prod", value: "   " },
		});
		expect(spaced.status).toBe(200);
		const spacedBody = JSON.parse(await spaced.text()) as { value_change: string };
		expect(spacedBody.value_change).toBe("value unchanged");

		const committed = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: {
				name: "github-app",
				description: "  next note  ",
				value: " \n\t ",
				revision,
			},
		});
		expect(committed.status).toBe(200);
		const raw = await committed.text();
		assertPublicPayload(raw);
		const body = JSON.parse(raw) as { description: string; revision: number; value_change: string };
		expect(body.value_change).toBe("value unchanged");
		expect(body.description).toBe("next note");
		expect(body.revision).toBe(revision + 1);
		expect(hasOwn(body, "value")).toBe(false);

		const stored = await storedRow(created.id);
		expect(stored.value).toBe(before.value);
		expect(stored.description).toBe("next note");
		expect(Number(stored.revision)).toBe(revision + 1);
		expect(isSealedString(stored.value)).toBe(true);

		const history = await historyRows();
		expect(history).toHaveLength(1);
		expect(envelopeText(history[0]?.sealed_envelope)).toBeNull();
		expect(namedFields(history[0]?.field_changes)).toEqual(["description"]);
		expect(JSON.stringify(history[0]?.field_changes)).toContain("next note");
		expect(JSON.stringify(history[0]?.field_changes).includes(ORIGINAL)).toBe(false);
	});

	test("rename onto another non-kms key is rejected", async () => {
		const first = await createSecret("alpha", "prod");
		const second = await createSecret("beta", "other");
		const before = await storedRow(first.id);
		const revision = Number(before.revision);
		const otherBefore = await storedRow(second.id);

		const preview = await testRequest(`/api/v1/manage/enterprise/org-secrets/${first.id}/preview`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "beta", description: "prod" },
		});
		expect(preview.status).toBe(200);
		const previewRaw = await preview.text();
		assertPublicPayload(previewRaw);
		const previewBody = JSON.parse(previewRaw) as { validation_code: string | null; validation_message: string | null };
		expect(previewBody.validation_code).toBe("ORG_SECRET_KEY_CONFLICT");
		expect(previewBody.validation_message).toBe("Another organization secret already uses this name.");
		expect(await historyRows()).toHaveLength(0);

		const rejected = await testRequest(`/api/v1/manage/enterprise/org-secrets/${first.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "beta", description: "prod", revision },
		});
		expect(rejected.status).toBe(409);
		const rejectedRaw = await rejected.text();
		assertPublicPayload(rejectedRaw);
		const conflict = JSON.parse(rejectedRaw) as { code: string; error: string };
		expect(conflict.code).toBe("ORG_SECRET_KEY_CONFLICT");
		expect(conflict.error).toBe("Another organization secret already uses this name.");
		expect(hasOwn(conflict, "value")).toBe(false);
		expect(hasOwn(conflict, "sealed_envelope")).toBe(false);

		let stored = await storedRow(first.id);
		expect(stored.key).toBe("alpha");
		expect(stored.value).toBe(before.value);
		expect(Number(stored.revision)).toBe(revision);
		expect((await storedRow(second.id)).value).toBe(otherBefore.value);
		expect(await historyRows()).toHaveLength(0);

		const credential = await testRequest("/api/v1/manage/kms/credentials", {
			method: "POST",
			token: seed.masterUser.token,
			body: { key: "kms-only", value: ORIGINAL, description: "prod" },
		});
		expect(credential.status).toBe(201);
		assertPublicPayload(await credential.text());

		const ontoKms = await testRequest(`/api/v1/manage/enterprise/org-secrets/${first.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "kms-only", description: "prod", revision },
		});
		expect(ontoKms.status).toBe(200);
		assertPublicPayload(await ontoKms.text());
		stored = await storedRow(first.id);
		expect(stored.key).toBe("kms-only");
		expect(stored.value).toBe(before.value);
		expect(Number(stored.revision)).toBe(revision + 1);

		const other = await seedOrg({
			orgName: "Other Org",
			orgSlug: `other-${crypto.randomUUID().slice(0, 8)}`,
			masterEmail: `other-${crypto.randomUUID().slice(0, 8)}@test.local`,
		});
		setupUserOrgTuples(other.masterUser.id, other.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const foreign = await testRequest("/api/v1/manage/enterprise/org-secrets", {
			method: "POST",
			token: other.masterUser.token,
			body: { key: "foreign-name", value: ORIGINAL, description: "elsewhere" },
		});
		expect(foreign.status).toBe(201);
		assertPublicPayload(await foreign.text());

		const ontoForeign = await testRequest(`/api/v1/manage/enterprise/org-secrets/${first.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "foreign-name", description: "prod", revision: revision + 1 },
		});
		expect(ontoForeign.status).toBe(200);
		stored = await storedRow(first.id);
		expect(stored.key).toBe("foreign-name");
		expect(stored.value).toBe(before.value);
	});

	test("legacy plaintext is sealed before archive and on a name-only edit", async () => {
		const db = await getDB();
		const rotatedId = crypto.randomUUID();
		const renamedId = crypto.randomUUID();
		await db.insertInto("org_secret").values([
			{
				id: rotatedId,
				org_id: seed.org.id,
				key: "legacy-rotate",
				value: LEGACY,
				description: "legacy",
				metadata: {},
				revision: 1,
				created_at: new Date(),
				updated_at: new Date(),
			},
			{
				id: renamedId,
				org_id: seed.org.id,
				key: "legacy-rename",
				value: LEGACY,
				description: "legacy",
				metadata: {},
				revision: 1,
				created_at: new Date(),
				updated_at: new Date(),
			},
		]).execute();

		const rotated = await testRequest(`/api/v1/manage/enterprise/org-secrets/${rotatedId}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "legacy-rotate", description: "legacy", value: SENTINEL, revision: 1 },
		});
		expect(rotated.status).toBe(200);
		const rotatedRaw = await rotated.text();
		assertPublicPayload(rotatedRaw);
		expect((JSON.parse(rotatedRaw) as { value_change: string }).value_change).toBe("value changed");

		const rotatedRow = await storedRow(rotatedId);
		expect(isSealedString(rotatedRow.value)).toBe(true);
		expect(rotatedRow.value.includes(LEGACY)).toBe(false);
		expect(rotatedRow.value.includes(SENTINEL)).toBe(false);
		expect(await digestSealed(rotatedId, rotatedRow.value)).toBe(sha256(SENTINEL));

		const rotatedHistory = (await historyRows()).filter(row => row.resource_id === rotatedId);
		expect(rotatedHistory).toHaveLength(1);
		const archived = envelopeText(rotatedHistory[0]?.sealed_envelope);
		expect(archived).toBeTruthy();
		expect(isSealedString(archived as string)).toBe(true);
		expect((archived as string).includes(LEGACY)).toBe(false);
		expect((archived as string).includes(SENTINEL)).toBe(false);
		expect(archived).not.toBe(LEGACY);
		expect(await digestSealed(rotatedId, archived as string)).toBe(sha256(LEGACY));
		expect(JSON.stringify(rotatedHistory[0]?.field_changes).includes(LEGACY)).toBe(false);

		const renamed = await testRequest(`/api/v1/manage/enterprise/org-secrets/${renamedId}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "legacy-renamed", description: "legacy", revision: 1 },
		});
		expect(renamed.status).toBe(200);
		const renamedRaw = await renamed.text();
		assertPublicPayload(renamedRaw);
		const renamedBody = JSON.parse(renamedRaw) as { key: string; value_change: string };
		expect(renamedBody.value_change).toBe("value unchanged");
		expect(renamedBody.key).toBe("legacy-renamed");

		const renamedRow = await storedRow(renamedId);
		expect(renamedRow.key).toBe("legacy-renamed");
		expect(isSealedString(renamedRow.value)).toBe(true);
		expect(renamedRow.value.includes(LEGACY)).toBe(false);
		expect(await digestSealed(renamedId, renamedRow.value)).toBe(sha256(LEGACY));
		const renamedHistory = (await historyRows()).filter(row => row.resource_id === renamedId);
		expect(renamedHistory).toHaveLength(1);
		expect(envelopeText(renamedHistory[0]?.sealed_envelope)).toBeNull();
		expect(namedFields(renamedHistory[0]?.field_changes)).toEqual(["name"]);
	});

	test("patch bumps revision, archives a rotation, and conflicts with a stale commit", async () => {
		const created = await createSecret("patch-target", "prod");
		const before = await storedRow(created.id);
		const revision = Number(before.revision);

		const preview = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/preview`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "patch-target-renamed", description: "prod" },
		});
		expect(preview.status).toBe(200);
		expect((JSON.parse(await preview.text()) as { revision: number }).revision).toBe(revision);

		const patched = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}`, {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { value: SENTINEL },
		});
		expect(patched.status).toBe(200);
		const patchedRaw = await patched.text();
		assertPublicPayload(patchedRaw);
		const patchedBody = JSON.parse(patchedRaw) as { key: string; revision: number };
		expect(patchedBody.key).toBe("patch-target");
		expect(patchedBody.revision).toBe(revision + 1);
		expect(hasOwn(patchedBody, "value")).toBe(false);
		expect(hasOwn(patchedBody, "sealed_envelope")).toBe(false);

		const stored = await storedRow(created.id);
		expect(Number(stored.revision)).toBe(revision + 1);
		expect(stored.value).not.toBe(before.value);
		expect(isSealedString(stored.value)).toBe(true);
		expect(stored.value.includes(SENTINEL)).toBe(false);
		expect(stored.value.includes(ORIGINAL)).toBe(false);
		expect(await digestSealed(created.id, stored.value)).toBe(sha256(SENTINEL));

		const history = await historyRows();
		expect(history).toHaveLength(1);
		expect(history[0]?.resource_id).toBe(created.id);
		expect(Number(history[0]?.revision)).toBe(revision + 1);
		expect(namedFields(history[0]?.field_changes)).toEqual([]);
		const archived = envelopeText(history[0]?.sealed_envelope);
		expect(archived).toBe(before.value);
		expect(isSealedString(archived as string)).toBe(true);
		expect((archived as string).includes(ORIGINAL)).toBe(false);
		expect((archived as string).includes(SENTINEL)).toBe(false);

		const stale = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "patch-target-renamed", description: "prod", revision },
		});
		expect(stale.status).toBe(409);
		const staleRaw = await stale.text();
		assertPublicPayload(staleRaw);
		const conflict = JSON.parse(staleRaw) as { code: string; current: { key: string; revision: number } };
		expect(conflict.code).toBe("KMS_EDIT_CONFLICT");
		expect(conflict.current.key).toBe("patch-target");
		expect(conflict.current.revision).toBe(revision + 1);
		expect(hasOwn(conflict, "value")).toBe(false);

		const after = await storedRow(created.id);
		expect(after.key).toBe("patch-target");
		expect(after.value).toBe(stored.value);
		expect(Number(after.revision)).toBe(revision + 1);
		expect(await historyRows()).toHaveLength(1);

		const db = await getDB();
		const legacyId = crypto.randomUUID();
		await db.insertInto("org_secret").values({
			id: legacyId,
			org_id: seed.org.id,
			key: "legacy-patch",
			value: LEGACY,
			description: "legacy",
			metadata: {},
			revision: 1,
			created_at: new Date(),
			updated_at: new Date(),
		}).execute();

		const legacyPatch = await testRequest(`/api/v1/manage/enterprise/org-secrets/${legacyId}`, {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { value: SENTINEL },
		});
		expect(legacyPatch.status).toBe(200);
		assertPublicPayload(await legacyPatch.text());
		const legacyRow = await storedRow(legacyId);
		expect(Number(legacyRow.revision)).toBe(2);
		expect(isSealedString(legacyRow.value)).toBe(true);
		expect(legacyRow.value.includes(LEGACY)).toBe(false);
		expect(await digestSealed(legacyId, legacyRow.value)).toBe(sha256(SENTINEL));
		const legacyHistory = (await historyRows()).filter(row => row.resource_id === legacyId);
		expect(legacyHistory).toHaveLength(1);
		const legacyArchived = envelopeText(legacyHistory[0]?.sealed_envelope);
		expect(isSealedString(legacyArchived as string)).toBe(true);
		expect((legacyArchived as string).includes(LEGACY)).toBe(false);
		expect(await digestSealed(legacyId, legacyArchived as string)).toBe(sha256(LEGACY));

		const noted = await createSecret("noted", "prod");
		const notedBefore = await storedRow(noted.id);
		const notePatch = await testRequest(`/api/v1/manage/enterprise/org-secrets/${noted.id}`, {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { description: "next" },
		});
		expect(notePatch.status).toBe(200);
		const notedRow = await storedRow(noted.id);
		expect(notedRow.value).toBe(notedBefore.value);
		expect(notedRow.description).toBe("next");
		expect(Number(notedRow.revision)).toBe(Number(notedBefore.revision) + 1);
		const noteHistory = (await historyRows()).filter(row => row.resource_id === noted.id);
		expect(noteHistory).toHaveLength(1);
		expect(envelopeText(noteHistory[0]?.sealed_envelope)).toBeNull();
		expect(namedFields(noteHistory[0]?.field_changes)).toEqual(["description"]);

		const notedCommit = await testRequest(`/api/v1/manage/enterprise/org-secrets/${noted.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "noted", description: "next", revision: Number(notedBefore.revision) },
		});
		expect(notedCommit.status).toBe(409);
		expect((JSON.parse(await notedCommit.text()) as { code: string }).code).toBe("KMS_EDIT_CONFLICT");
		expect((await storedRow(noted.id)).value).toBe(notedBefore.value);
	});

	test("another org and a caller without org settings cannot edit the secret", async () => {
		const created = await createSecret("scoped", "prod");
		const before = await storedRow(created.id);
		const revision = Number(before.revision);

		const other = await seedOrg({
			orgName: "Foreign Org",
			orgSlug: `foreign-${crypto.randomUUID().slice(0, 8)}`,
			masterEmail: `foreign-${crypto.randomUUID().slice(0, 8)}@test.local`,
		});
		setupUserOrgTuples(other.masterUser.id, other.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});

		const foreignPreview = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/preview`, {
			method: "POST",
			token: other.masterUser.token,
			body: { name: "stolen", description: "prod", value: SENTINEL },
		});
		expect(foreignPreview.status).toBe(404);
		assertPublicPayload(await foreignPreview.text());

		const foreignCommit = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/commit`, {
			method: "POST",
			token: other.masterUser.token,
			body: { name: "stolen", description: "prod", value: SENTINEL, revision },
		});
		expect(foreignCommit.status).toBe(404);
		assertPublicPayload(await foreignCommit.text());

		const foreignPatch = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}`, {
			method: "PATCH",
			token: other.masterUser.token,
			body: { value: SENTINEL },
		});
		expect(foreignPatch.status).toBe(404);
		assertPublicPayload(await foreignPatch.text());

		const developer = await seedUser(seed.org.id, seed.roles.developer.id);
		setupUserOrgTuples(developer.id, seed.org.id, {
			can_view: true,
			can_edit: true,
		});

		const deniedPreview = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/preview`, {
			method: "POST",
			token: developer.token,
			body: { name: "stolen" },
		});
		expect(deniedPreview.status).toBe(403);
		assertPublicPayload(await deniedPreview.text());

		const deniedCommit = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}/commit`, {
			method: "POST",
			token: developer.token,
			body: { name: "stolen", value: SENTINEL, revision },
		});
		expect(deniedCommit.status).toBe(403);
		assertPublicPayload(await deniedCommit.text());

		const deniedPatch = await testRequest(`/api/v1/manage/enterprise/org-secrets/${created.id}`, {
			method: "PATCH",
			token: developer.token,
			body: { description: "nope", value: SENTINEL },
		});
		expect(deniedPatch.status).toBe(403);
		assertPublicPayload(await deniedPatch.text());

		const stored = await storedRow(created.id);
		expect(stored.key).toBe("scoped");
		expect(stored.description).toBe("prod");
		expect(stored.value).toBe(before.value);
		expect(Number(stored.revision)).toBe(revision);
		expect(await historyRows()).toHaveLength(0);
	});
});
