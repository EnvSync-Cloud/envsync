import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { CmkService } from "envsync-enterprise/services/cmk.service.ts";
import { CmkCredentialService } from "envsync-enterprise/services/cmk-credential.service.ts";
import { CmkRewrapWorker } from "envsync-enterprise/services/cmk-rewrap.worker.ts";

import { EditionPolicyService } from "@/services/edition-policy.service";

import { cleanupDB, getDB, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { resetFGA, setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";

const ORIGINAL = "credential-preview-plaintext";
const SENTINEL = "SENTINEL_KMS_CREDENTIAL_VALUE";

let seed: SeedOrgResult;

function assertPublicPayload(raw: string) {
	const leaked =
		raw.includes(SENTINEL) ||
		raw.includes(ORIGINAL) ||
		raw.includes(Buffer.from(SENTINEL).toString("base64")) ||
		raw.includes(Buffer.from(ORIGINAL).toString("base64")) ||
		raw.includes("sealed_envelope") ||
		raw.includes("ciphertext") ||
		raw.includes("key_version_id");
	expect(leaked).toBe(false);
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

async function createCredential(key = "aws-prod", description: string | null = "prod") {
	const res = await testRequest("/api/v1/manage/kms/credentials", {
		method: "POST",
		token: seed.masterUser.token,
		body: { key, value: ORIGINAL, description },
	});
	expect(res.status).toBe(201);
	const raw = await res.text();
	assertPublicPayload(raw);
	const body = JSON.parse(raw) as { id: string; key: string; revision?: number };
	expect(body).not.toHaveProperty("value");
	expect(body.key).toBe(key);
	return body;
}

async function storedRow(id: string) {
	const db = await getDB();
	return db
		.selectFrom("org_secret")
		.select(["key", "description", "value", "revision"])
		.where("id", "=", id)
		.executeTakeFirstOrThrow();
}

async function historyRows() {
	const db = await getDB();
	return db
		.selectFrom("kms_edit_revision")
		.select(["resource_type", "resource_id", "revision", "field_changes", "sealed_envelope"])
		.where("org_id", "=", seed.org.id)
		.where("resource_type", "=", "kms_credential")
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

describe("KMS credential edit lane", () => {
	test("credential preview shows the name only", async () => {
		const created = await createCredential("aws-prod", "prod");
		const before = await storedRow(created.id);

		const res = await testRequest(`/api/v1/manage/kms/credentials/${created.id}/preview`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "aws-prod-renamed", description: "prod" },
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
		};
		expect(body.revision).toBe(1);
		expect(body.before.key).toBe("aws-prod");
		expect(body.after.key).toBe("aws-prod-renamed");
		expect(body.value_change).toBe("value unchanged");
		expect(body.diff).toEqual([{ field: "name", before: "aws-prod", after: "aws-prod-renamed" }]);
		expect(hasOwn(body, "value")).toBe(false);
		expect(raw.includes("value unchanged")).toBe(true);

		const after = await storedRow(created.id);
		expect(after.key).toBe("aws-prod");
		expect(after.key).toBe(before.key);
		expect(Number(after.revision)).toBe(Number(before.revision));
		expect(after.value).toBe(before.value);
		expect(await historyRows()).toHaveLength(0);
	});

	test("credential value change hides the plaintext", async () => {
		const created = await createCredential("aws-prod", "prod");
		const committed = await testRequest(`/api/v1/manage/kms/credentials/${created.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: {
				name: "aws-prod",
				description: "prod",
				value: SENTINEL,
				revision: 1,
			},
		});
		expect(committed.status).toBe(200);
		const raw = await committed.text();
		assertPublicPayload(raw);
		const body = JSON.parse(raw) as { key: string; revision: number; value_change: string };
		expect(body.value_change).toBe("value changed");
		expect(body.key).toBe("aws-prod");
		expect(body.revision).toBe(2);
		expect(hasOwn(body, "value")).toBe(false);
		expect(hasOwn(body, "sealed_envelope")).toBe(false);
		expect(raw.includes("value changed")).toBe(true);

		const stored = await storedRow(created.id);
		expect(stored.key).toBe("aws-prod");
		expect(Number(stored.revision)).toBe(2);
		expect(stored.value.includes(SENTINEL)).toBe(false);
		expect(stored.value.includes(ORIGINAL)).toBe(false);

		const history = await historyRows();
		expect(history).toHaveLength(1);
		expect(history[0]?.resource_id).toBe(created.id);
		expect(Number(history[0]?.revision)).toBe(2);
		const sealed = history[0]?.sealed_envelope;
		expect(sealed).toBeTruthy();
		const sealedText = Buffer.from(sealed as Uint8Array).toString("utf8");
		expect(sealedText.includes(SENTINEL)).toBe(false);
		expect(sealedText.includes(ORIGINAL)).toBe(false);
		expect(sealedText.includes("ciphertext")).toBe(true);

		const plaintext = await CmkCredentialService.decryptValue(seed.org.id, created.id);
		expect(createHash("sha256").update(plaintext).digest("hex")).toBe(
			createHash("sha256").update(SENTINEL).digest("hex"),
		);

		const listed = await testRequest("/api/v1/manage/kms", { token: seed.masterUser.token });
		expect(listed.status).toBe(200);
		const listedRaw = await listed.text();
		assertPublicPayload(listedRaw);
		const listedBody = JSON.parse(listedRaw) as { credentials?: Array<Record<string, unknown>> };
		const row = listedBody.credentials?.find(item => item.id === created.id);
		expect(row).toBeDefined();
		expect(Object.hasOwn(row as object, "value")).toBe(false);
		expect(Object.hasOwn(row as object, "sealed_envelope")).toBe(false);
	});

	test("credential conflict and empty name", async () => {
		const created = await createCredential("original-name", "prod");

		const stale = await testRequest(`/api/v1/manage/kms/credentials/${created.id}/commit`, {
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
		expect(conflict.current.revision).toBe(1);
		expect(hasOwn(conflict, "value")).toBe(false);
		expect(hasOwn(conflict, "sealed_envelope")).toBe(false);

		let stored = await storedRow(created.id);
		expect(stored.key).toBe("original-name");
		expect(Number(stored.revision)).toBe(1);
		expect(await historyRows()).toHaveLength(0);

		const emptyPreview = await testRequest(`/api/v1/manage/kms/credentials/${created.id}/preview`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "" },
		});
		expect(emptyPreview.status).toBe(400);
		assertPublicPayload(await emptyPreview.text());

		const blankPreview = await testRequest(`/api/v1/manage/kms/credentials/${created.id}/preview`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "   " },
		});
		expect(blankPreview.status).toBe(400);

		const emptyCommit = await testRequest(`/api/v1/manage/kms/credentials/${created.id}/commit`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "", revision: 1 },
		});
		expect(emptyCommit.status).toBe(400);

		stored = await storedRow(created.id);
		expect(stored.key).toBe("original-name");
		expect(Number(stored.revision)).toBe(1);
		expect(await historyRows()).toHaveLength(0);
	});

	test("credential edit refuses a non-admin", async () => {
		const created = await createCredential("aws-prod", "prod");
		const developer = await seedUser(seed.org.id, seed.roles.developer.id);
		setupUserOrgTuples(developer.id, seed.org.id, {
			can_view: true,
			can_edit: true,
		});

		const preview = await testRequest(`/api/v1/manage/kms/credentials/${created.id}/preview`, {
			method: "POST",
			token: developer.token,
			body: { name: "renamed" },
		});
		expect(preview.status).toBe(403);
		assertPublicPayload(await preview.text());

		const commit = await testRequest(`/api/v1/manage/kms/credentials/${created.id}/commit`, {
			method: "POST",
			token: developer.token,
			body: { name: "renamed", value: SENTINEL, revision: 1 },
		});
		expect(commit.status).toBe(403);
		assertPublicPayload(await commit.text());

		const stored = await storedRow(created.id);
		expect(stored.key).toBe("aws-prod");
		expect(Number(stored.revision)).toBe(1);
		expect(stored.value.includes(SENTINEL)).toBe(false);
		expect(await historyRows()).toHaveLength(0);
	});
});
