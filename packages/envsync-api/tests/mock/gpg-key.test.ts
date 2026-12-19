import { randomUUID } from "node:crypto";
import * as openpgp from "openpgp";

import { beforeEach, describe, expect, test } from "bun:test";

import { getDB, seedOrg, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { MockKMSClient } from "../helpers/kms";
import { testRequest, type TestResponse } from "../helpers/request";

let seed: SeedOrgResult;

async function readBody(res: TestResponse): Promise<{ body: any; text: string }> {
	const text = await res.text();
	return { body: JSON.parse(text), text };
}

async function generateKey(overrides: Record<string, unknown> = {}) {
	const res = await testRequest("/api/gpg_key/generate", {
		method: "PUT",
		token: seed.masterUser.token,
		body: {
			name: "Signing key",
			email: "signer@test.local",
			algorithm: "ecc-curve25519",
			usage_flags: ["sign", "encrypt"],
			is_default: true,
			...overrides,
		},
	});
	expect(res.status).toBe(201);
	const { body, text } = await readBody(res);
	return { body, text };
}

async function vaultBlob(fingerprint: string) {
	const entry = await MockKMSClient.vaultRead(
		{
			orgId: seed.org.id,
			scopeId: "gpg",
			entryType: "gpg",
			key: fingerprint,
			clientSideDecrypt: false,
		},
		"mock-session-token",
	);
	return JSON.parse(entry.encryptedValue.toString("utf-8")) as {
		armored_private_key: string;
		passphrase: string;
	};
}

async function gpgKeyCount() {
	const db = await getDB();
	const rows = await db.selectFrom("gpg_keys").select("id").where("org_id", "=", seed.org.id).execute();
	return rows.length;
}

function assertNoPrivateMaterial(text: string, blob?: { armored_private_key: string; passphrase: string }) {
	expect(text).not.toContain("BEGIN PGP PRIVATE KEY");
	if (blob) {
		expect(text).not.toContain(blob.passphrase);
		expect(text).not.toContain(blob.armored_private_key);
	}
}

async function makeArmoredKeyPair(passphrase: string) {
	const { publicKey, privateKey } = await openpgp.generateKey({
		type: "ecc",
		curve: "curve25519",
		userIDs: [{ name: "Import Test", email: "import@test.local" }],
		passphrase,
		format: "armored",
	} as openpgp.KeyOptions & { format: "armored" });
	return { publicKey: publicKey as string, privateKey: privateKey as string };
}

beforeEach(async () => {
	seed = await seedOrg();
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
		have_gpg_access: true,
	});
});

describe("GPG key generate", () => {
	test("generate key keeps the armored private key in the vault write", async () => {
		const { body, text } = await generateKey({ name: "Signing key", is_default: true });

		expect(body.id).toBeDefined();
		expect(body.fingerprint).toMatch(/^[0-9A-F]{40}$/);
		expect(body.private_key_ref).toBe(`vault:gpg:${seed.org.id}:${body.fingerprint}`);

		const blob = await vaultBlob(body.fingerprint);
		expect(blob.armored_private_key).toContain("BEGIN PGP PRIVATE KEY BLOCK");
		expect(blob.passphrase.length).toBeGreaterThan(0);

		// The vault write captured by the KMS mock is the only place the passphrase appears.
		assertNoPrivateMaterial(text, blob);

		const db = await getDB();
		const rows = await db.selectFrom("gpg_keys").selectAll().where("id", "=", body.id).execute();
		expect(rows).toHaveLength(1);
		assertNoPrivateMaterial(JSON.stringify(rows[0]), blob);
	});
});

describe("GPG key read", () => {
	test("list and get omit passphrase and private key", async () => {
		const { body: generated } = await generateKey();
		const blob = await vaultBlob(generated.fingerprint);

		const listRes = await testRequest("/api/gpg_key", {
			token: seed.masterUser.token,
			query: { page: "1", per_page: "50" },
		});
		expect(listRes.status).toBe(200);
		const list = await readBody(listRes);
		expect(Array.isArray(list.body)).toBe(true);
		expect(list.body.some((k: any) => k.id === generated.id)).toBe(true);
		assertNoPrivateMaterial(list.text, blob);

		const getRes = await testRequest(`/api/gpg_key/${generated.id}`, {
			token: seed.masterUser.token,
		});
		expect(getRes.status).toBe(200);
		const get = await readBody(getRes);
		expect(get.body.fingerprint).toBe(generated.fingerprint);
		assertNoPrivateMaterial(get.text, blob);
	});

	test("get key of a missing id returns 404", async () => {
		const res = await testRequest(`/api/gpg_key/${randomUUID()}`, {
			token: seed.masterUser.token,
		});
		expect(res.status).toBe(404);
	});

	test("export returns the public key only", async () => {
		const { body: key } = await generateKey();
		const blob = await vaultBlob(key.fingerprint);

		const res = await testRequest(`/api/gpg_key/${key.id}/export`, {
			token: seed.masterUser.token,
		});
		expect(res.status).toBe(200);
		const { body, text } = await readBody(res);
		expect(body.public_key).toContain("BEGIN PGP PUBLIC KEY BLOCK");
		expect(body.fingerprint).toBe(key.fingerprint);
		assertNoPrivateMaterial(text, blob);
	});
});

describe("GPG sign and verify", () => {
	test("sign and verify round trip", async () => {
		const { body: key } = await generateKey({ is_default: false });
		const data = Buffer.from("round trip payload").toString("base64");

		const signRes = await testRequest("/api/gpg_key/sign", {
			method: "POST",
			token: seed.masterUser.token,
			body: { gpg_key_id: key.id, data, mode: "binary", detached: true },
		});
		expect(signRes.status).toBe(200);
		const signed = await readBody(signRes);
		expect(signed.text).toContain("BEGIN PGP SIGNATURE");
		expect(signed.body.key_id).toBe(key.id);
		expect(signed.body.fingerprint).toBe(key.fingerprint);
		assertNoPrivateMaterial(signed.text);

		const verifyRes = await testRequest("/api/gpg_key/verify", {
			method: "POST",
			token: seed.masterUser.token,
			body: { data, signature: signed.body.signature, gpg_key_id: key.id },
		});
		expect(verifyRes.status).toBe(200);
		const verified = await readBody(verifyRes);
		expect(verified.body.valid).toBe(true);
		expect(verified.body.signer_fingerprint).toBe(key.fingerprint);

		// Without a key id the service tries every org key.
		const anyRes = await testRequest("/api/gpg_key/verify", {
			method: "POST",
			token: seed.masterUser.token,
			body: { data, signature: signed.body.signature },
		});
		expect(anyRes.status).toBe(200);
		const anyVerified = await readBody(anyRes);
		expect(anyVerified.body.valid).toBe(true);
		expect(anyVerified.body.signer_key_id).toBe(key.id);
	});

	test("revoke then sign is refused", async () => {
		const { body: key } = await generateKey();

		const revokeRes = await testRequest(`/api/gpg_key/${key.id}/revoke`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { reason: "compromised" },
		});
		expect(revokeRes.status).toBe(200);
		const revoked = await readBody(revokeRes);
		expect(revoked.body.status).toBe("revoked");
		expect(revoked.body.revoked_at).not.toBeNull();

		const data = Buffer.from("sign after revoke").toString("base64");
		const signRes = await testRequest("/api/gpg_key/sign", {
			method: "POST",
			token: seed.masterUser.token,
			body: { gpg_key_id: key.id, data, mode: "binary", detached: true },
		});
		expect(signRes.status).toBe(422);
		const refused = await readBody(signRes);
		expect(refused.body.code).toBe("BUSINESS_RULE_VIOLATION");
	});
});

describe("GPG key rotate", () => {
	test("rotate replaces the default and the old key does not verify", async () => {
		const { body: original } = await generateKey({ name: "Original", is_default: true });

		const rotateRes = await testRequest(`/api/gpg_key/${original.id}/rotate`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { algorithm: "ecc-curve25519", revoke_previous: false, set_new_default: true },
		});
		expect(rotateRes.status).toBe(200);
		const rotated = await readBody(rotateRes);
		expect(rotated.body.id).not.toBe(original.id);
		expect(rotated.body.supersedes_gpg_key_id).toBe(original.id);
		expect(rotated.body.is_default).toBe(true);

		const listRes = await testRequest("/api/gpg_key", {
			token: seed.masterUser.token,
			query: { page: "1", per_page: "50" },
		});
		const list = await readBody(listRes);
		const oldRow = list.body.find((k: any) => k.id === original.id);
		expect(oldRow.is_default).toBe(false);

		const data = Buffer.from("rotated payload").toString("base64");
		const signRes = await testRequest("/api/gpg_key/sign", {
			method: "POST",
			token: seed.masterUser.token,
			body: { gpg_key_id: rotated.body.id, data, mode: "binary", detached: true },
		});
		expect(signRes.status).toBe(200);
		const signed = await readBody(signRes);

		// A signature from the rotated key does not verify against the old key.
		const oldVerify = await testRequest("/api/gpg_key/verify", {
			method: "POST",
			token: seed.masterUser.token,
			body: { data, signature: signed.body.signature, gpg_key_id: original.id },
		});
		expect(oldVerify.status).toBe(200);
		const oldResult = await readBody(oldVerify);
		expect(oldResult.body.valid).toBe(false);

		const newVerify = await testRequest("/api/gpg_key/verify", {
			method: "POST",
			token: seed.masterUser.token,
			body: { data, signature: signed.body.signature, gpg_key_id: rotated.body.id },
		});
		const newResult = await readBody(newVerify);
		expect(newResult.body.valid).toBe(true);
	});
});

describe("GPG key import", () => {
	test("import key without private material is refused", async () => {
		const { publicKey } = await makeArmoredKeyPair("unused-passphrase");

		// No private key at all: the key carries no private material.
		const missingRes = await testRequest("/api/gpg_key/import", {
			method: "PUT",
			token: seed.masterUser.token,
			body: { name: "Public only", armored_public_key: publicKey },
		});
		expect(missingRes.status).toBe(422);
		const missing = await readBody(missingRes);
		expect(missing.body.code).toBe("BUSINESS_RULE_VIOLATION");

		// Empty private key material.
		const emptyRes = await testRequest("/api/gpg_key/import", {
			method: "PUT",
			token: seed.masterUser.token,
			body: { name: "Empty material", armored_public_key: publicKey, armored_private_key: "" },
		});
		expect(emptyRes.status).toBe(422);

		// A block with no private key material in it (public material only).
		const strippedRes = await testRequest("/api/gpg_key/import", {
			method: "PUT",
			token: seed.masterUser.token,
			body: { name: "No private material", armored_public_key: publicKey, armored_private_key: publicKey },
		});
		expect(strippedRes.status).toBe(422);
		const stripped = await readBody(strippedRes);
		expect(stripped.body.code).toBe("BUSINESS_RULE_VIOLATION");

		// Every refusal writes no row.
		expect(await gpgKeyCount()).toBe(0);
	});

	test("import key with private material re-encrypts into the vault", async () => {
		const passphrase = `import-pass-${randomUUID()}`;
		const { publicKey, privateKey } = await makeArmoredKeyPair(passphrase);

		const res = await testRequest("/api/gpg_key/import", {
			method: "PUT",
			token: seed.masterUser.token,
			body: {
				name: "Imported key",
				armored_public_key: publicKey,
				armored_private_key: privateKey,
				passphrase,
			},
		});
		expect(res.status).toBe(201);
		const { body, text } = await readBody(res);
		expect(body.private_key_ref).toBe(`vault:gpg:${seed.org.id}:${body.fingerprint}`);
		expect(body.trust_level).toBe("unknown");

		const blob = await vaultBlob(body.fingerprint);
		expect(blob.armored_private_key).not.toBe(privateKey);
		expect(blob.armored_private_key).toContain("BEGIN PGP PRIVATE KEY BLOCK");
		expect(blob.passphrase.length).toBeGreaterThan(0);
		expect(blob.passphrase).not.toBe(passphrase);

		const parsed = await openpgp.readPrivateKey({ armoredKey: blob.armored_private_key });
		const decrypted = await openpgp.decryptKey({ privateKey: parsed, passphrase: blob.passphrase });
		expect(decrypted.isDecrypted()).toBe(true);

		// The vault write is the only place the passphrase appears.
		assertNoPrivateMaterial(text, blob);
		expect(text).not.toContain(passphrase);
	});
});

describe("GPG key lifecycle", () => {
	test("update trust level stores the new trust level", async () => {
		const { body: key } = await generateKey();

		const res = await testRequest(`/api/gpg_key/${key.id}/trust`, {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { trust_level: "full" },
		});
		expect(res.status).toBe(200);
		const { body } = await readBody(res);
		expect(body.trust_level).toBe("full");
	});

	test("extend expiry refuses a revoked key", async () => {
		const { body: key } = await generateKey();

		const extendRes = await testRequest(`/api/gpg_key/${key.id}/extend-expiry`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { expires_in_days: 30 },
		});
		expect(extendRes.status).toBe(200);
		const extended = await readBody(extendRes);
		expect(extended.body.expires_at).not.toBeNull();

		await testRequest(`/api/gpg_key/${key.id}/revoke`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { reason: "compromised" },
		});

		const refused = await testRequest(`/api/gpg_key/${key.id}/extend-expiry`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { expires_in_days: 30 },
		});
		expect(refused.status).toBe(422);
		const body = await readBody(refused);
		expect(body.body.code).toBe("BUSINESS_RULE_VIOLATION");
	});

	test("delete removes the row and the vault entry", async () => {
		const { body: key } = await generateKey();
		expect(await gpgKeyCount()).toBe(1);

		const res = await testRequest(`/api/gpg_key/${key.id}`, {
			method: "DELETE",
			token: seed.masterUser.token,
		});
		expect(res.status).toBe(200);
		expect(await gpgKeyCount()).toBe(0);

		await expect(
			MockKMSClient.vaultRead(
				{
					orgId: seed.org.id,
					scopeId: "gpg",
					entryType: "gpg",
					key: key.fingerprint,
					clientSideDecrypt: false,
				},
				"mock-session-token",
			),
		).rejects.toThrow();
	});
});
