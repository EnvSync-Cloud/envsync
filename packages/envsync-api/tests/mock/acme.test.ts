import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { X509Certificate } from "node:crypto";
import { exportJWK, FlattenedSign, generateKeyPair, importPKCS8, type JWK, type KeyLike } from "jose";
import { v4 as uuidv4 } from "uuid";

import { CertificateService } from "@/services/certificate.service";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { OrgFeatureGrantService } from "@/services/org-feature-grant.service";
import { DB, JsonValue } from "@/libs/db";
import { AcmeService, normalizeSerialHex } from "envsync-enterprise";
import { seedOrg, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { registerMockPkiLeaf, resetVaultStore } from "../helpers/kms";
import { testRequest } from "../helpers/request";

let seed: SeedOrgResult;

beforeAll(async () => {
	seed = await seedOrg();
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
	});
	await CertificateService.initOrgCA(seed.org.id, "ACME Org", seed.masterUser.id);
});

afterEach(() => {
	resetVaultStore();
	EditionPolicyService.clearTestOverrides();
	OrgFeatureGrantService.clearTestOverrides();
});

function entitle() {
	EditionPolicyService.setTestOverrides({ edition: "enterprise", deployment_mode: "hosted" });
	OrgFeatureGrantService.setTestOverrides({
		grant: {
			org_id: seed.org.id,
			plan: "enterprise",
			features: [],
			limits: null,
			overlay_features: [],
			source: "support",
			updated_by: "test",
			created_at: "2026-09-18T00:00:00.000Z",
			updated_at: "2026-09-18T00:00:00.000Z",
		},
	});
}

async function mintLeaf() {
	const dir = mkdtempSync(join(tmpdir(), "acme-leaf-"));
	try {
		const keyPath = join(dir, "key.pem");
		const certPath = join(dir, "cert.pem");
		const generated = spawnSync(
			"openssl",
			[
				"req",
				"-x509",
				"-newkey",
				"ec",
				"-pkeyopt",
				"ec_paramgen_curve:P-256",
				"-keyout",
				keyPath,
				"-out",
				certPath,
				"-days",
				"90",
				"-nodes",
				"-subj",
				"/CN=app.internal",
			],
			{ encoding: "utf8" },
		);
		if (generated.status !== 0) {
			throw new Error(generated.stderr || "openssl failed to mint a leaf certificate");
		}
		const pem = readFileSync(certPath, "utf8");
		const keyPem = readFileSync(keyPath, "utf8");
		const parsed = new X509Certificate(pem);
		const der = Buffer.from(parsed.raw);
		const privateKey = await importPKCS8(keyPem, "ES256");
		return {
			publicKey: parsed.publicKey,
			privateKey,
			der,
			pem,
			serialHex: normalizeSerialHex(parsed.serialNumber),
			certificateB64: der.toString("base64url"),
		};
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

async function insertIssuedLeaf(accountId: string, leaf: Awaited<ReturnType<typeof mintLeaf>>) {
	const db = await DB.getInstance();
	const now = new Date();
	const certId = uuidv4();
	const orderId = uuidv4();
	await db
		.insertInto("org_certificates")
		.values({
			id: certId,
			org_id: seed.org.id,
			user_id: seed.masterUser.id,
			serial_hex: leaf.serialHex,
			cert_type: "leaf",
			subject_cn: "app.internal",
			subject_email: null,
			status: "active",
			cert_pem: leaf.pem,
			description: "ACME leaf",
			metadata: new JsonValue({ issued_source: "acme-test" }),
			is_system_generated: false,
			encrypted_key_pem: null,
			supersedes_certificate_id: null,
			app_id: null,
			env_type_id: null,
			sans: [],
			auto_renew: false,
			renew_days_before: 30,
			not_before: now,
			not_after: new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000),
			created_at: now,
			updated_at: now,
		})
		.execute();
	await db
		.insertInto("acme_orders")
		.values({
			id: orderId,
			org_id: seed.org.id,
			account_id: accountId,
			status: "valid",
			identifiers: new JsonValue([{ type: "dns", value: "app.internal" }]),
			csr_pem: null,
			cert_id: certId,
			expires_at: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
			created_at: now,
			updated_at: now,
		})
		.execute();
	registerMockPkiLeaf(leaf.serialHex, seed.org.id);
	return { certId, orderId };
}

async function signRevoke(params: {
	privateKey: KeyLike;
	header: Record<string, unknown>;
	certificateB64: string;
	reason?: number;
}) {
	const nonceRes = await testRequest(`/api/acme/${seed.org.slug}/new-nonce`);
	const nonce = nonceRes.headers.get("Replay-Nonce");
	if (!nonce) {
		throw new Error("ACME nonce was missing");
	}
	return new FlattenedSign(
		new TextEncoder().encode(JSON.stringify({ certificate: params.certificateB64, reason: params.reason ?? 0 })),
	)
		.setProtectedHeader({
			alg: "ES256",
			nonce,
			url: `http://localhost/api/acme/${seed.org.slug}/revoke-cert`,
			...params.header,
		})
		.sign(params.privateKey);
}

describe("AcmeService", () => {
	test("directory advertises revokeCert and documents skipped RFC 8555 challenges", () => {
		const directory = AcmeService.directory("acme-org", "https://api.example.com");
		expect(directory.revokeCert).toBe("https://api.example.com/api/acme/acme-org/revoke-cert");
		expect(directory.meta.envsyncInternalNamesSkipChallenges).toBe(true);
		expect(directory.meta.envsyncInternalNamesSkipChallengesNote).toMatch(/skip RFC 8555 challenges/i);
		expect(directory.newNonce).toBe("https://api.example.com/api/acme/acme-org/new-nonce");
	});

	test("creates an account and order for an internal name", async () => {
		entitle();
		const eab = await AcmeService.createEab(seed.org.id, seed.masterUser.id);
		const account = await AcmeService.newAccount({
			orgSlug: seed.org.slug,
			kid: eab.kid,
			hmac_key: eab.hmac_key,
			jwk_thumbprint: "test-thumb",
		});
		const order = await AcmeService.newOrder({
			orgSlug: seed.org.slug,
			account_id: account.id,
			identifiers: [{ type: "dns", value: "app.internal" }],
		});
		expect(order.status).toBe("ready");
	});

	test("rejects public hostnames", async () => {
		entitle();
		const eab = await AcmeService.createEab(seed.org.id, seed.masterUser.id);
		const account = await AcmeService.newAccount({
			orgSlug: seed.org.slug,
			kid: eab.kid,
			hmac_key: eab.hmac_key,
			jwk_thumbprint: "test-thumb-2",
		});
		await expect(
			AcmeService.newOrder({
				orgSlug: seed.org.slug,
				account_id: account.id,
				identifiers: [{ type: "dns", value: "example.com" }],
			}),
		).rejects.toThrow(/not allowed/);
	});
});

describe("ACME certificate revocation", () => {
	test("HTTP directory includes revokeCert", async () => {
		const res = await testRequest(`/api/acme/${seed.org.slug}/directory`);
		expect(res.status).toBe(200);
		const directory = await res.json<{ revokeCert: string }>();
		expect(directory.revokeCert).toBe(`http://localhost/api/acme/${seed.org.slug}/revoke-cert`);
	});

	test("revokes with account-key JWS and records actor", async () => {
		entitle();
		const { publicKey, privateKey } = await generateKeyPair("ES256", { extractable: true });
		const jwk = (await exportJWK(publicKey)) as JWK;
		const eab = await AcmeService.createEab(seed.org.id, seed.masterUser.id);
		const account = await AcmeService.newAccount({
			orgSlug: seed.org.slug,
			kid: eab.kid,
			hmac_key: eab.hmac_key,
			jwk_thumbprint: "account-revoke-thumb",
			jwk: jwk as Record<string, unknown>,
		});
		const leaf = await mintLeaf();
		const { certId } = await insertIssuedLeaf(account.id, leaf);
		const jws = await signRevoke({
			privateKey,
			header: { kid: account.id },
			certificateB64: leaf.certificateB64,
			reason: 1,
		});
		const res = await testRequest(`/api/acme/${seed.org.slug}/revoke-cert`, {
			method: "POST",
			headers: { "Content-Type": "application/jose+json" },
			body: jws,
		});
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("");

		const listed = await AcmeService.listCertificates(seed.org.id);
		const row = listed.find(item => item.id === certId);
		expect(row?.status).toBe("revoked");
		expect(row?.revocation_reason).toBe(1);
		expect(row?.revoked_by).toBe(`acme_account:${account.id}`);
	});

	test("revokes with certificate-key JWS", async () => {
		entitle();
		const eab = await AcmeService.createEab(seed.org.id, seed.masterUser.id);
		const account = await AcmeService.newAccount({
			orgSlug: seed.org.slug,
			kid: eab.kid,
			hmac_key: eab.hmac_key,
			jwk_thumbprint: "cert-key-revoke-thumb",
		});
		const leaf = await mintLeaf();
		const { certId } = await insertIssuedLeaf(account.id, leaf);
		const certJwk = await exportJWK(leaf.publicKey);
		const jws = await signRevoke({
			privateKey: leaf.privateKey,
			header: { jwk: certJwk },
			certificateB64: leaf.certificateB64,
		});
		const res = await testRequest(`/api/acme/${seed.org.slug}/revoke-cert`, {
			method: "POST",
			headers: { "Content-Type": "application/jose+json" },
			body: jws,
		});
		expect(res.status).toBe(200);
		const listed = await AcmeService.listCertificates(seed.org.id);
		expect(listed.find(item => item.id === certId)?.revoked_by).toBe("acme_cert_key");
	});

	test("returns alreadyRevoked for a second revoke", async () => {
		entitle();
		const { publicKey, privateKey } = await generateKeyPair("ES256", { extractable: true });
		const jwk = (await exportJWK(publicKey)) as JWK;
		const eab = await AcmeService.createEab(seed.org.id, seed.masterUser.id);
		const account = await AcmeService.newAccount({
			orgSlug: seed.org.slug,
			kid: eab.kid,
			hmac_key: eab.hmac_key,
			jwk_thumbprint: "already-revoked-thumb",
			jwk: jwk as Record<string, unknown>,
		});
		const leaf = await mintLeaf();
		await insertIssuedLeaf(account.id, leaf);
		const first = await signRevoke({
			privateKey,
			header: { kid: account.id },
			certificateB64: leaf.certificateB64,
		});
		expect(
			(
				await testRequest(`/api/acme/${seed.org.slug}/revoke-cert`, {
					method: "POST",
					headers: { "Content-Type": "application/jose+json" },
					body: first,
				})
			).status,
		).toBe(200);
		const second = await signRevoke({
			privateKey,
			header: { kid: account.id },
			certificateB64: leaf.certificateB64,
		});
		const res = await testRequest(`/api/acme/${seed.org.slug}/revoke-cert`, {
			method: "POST",
			headers: { "Content-Type": "application/jose+json" },
			body: second,
		});
		expect(res.status).toBe(400);
		const problem = await res.json<{ type: string }>();
		expect(problem.type).toBe("urn:ietf:params:acme:error:alreadyRevoked");
	});

	test("rejects an unauthorized account key", async () => {
		entitle();
		const ownerKeys = await generateKeyPair("ES256", { extractable: true });
		const strangerKeys = await generateKeyPair("ES256", { extractable: true });
		const eab = await AcmeService.createEab(seed.org.id, seed.masterUser.id);
		const owner = await AcmeService.newAccount({
			orgSlug: seed.org.slug,
			kid: eab.kid,
			hmac_key: eab.hmac_key,
			jwk_thumbprint: "owner-thumb",
			jwk: (await exportJWK(ownerKeys.publicKey)) as Record<string, unknown>,
		});
		const stranger = await AcmeService.newAccount({
			orgSlug: seed.org.slug,
			kid: eab.kid,
			hmac_key: eab.hmac_key,
			jwk_thumbprint: "stranger-thumb",
			jwk: (await exportJWK(strangerKeys.publicKey)) as Record<string, unknown>,
		});
		const leaf = await mintLeaf();
		await insertIssuedLeaf(owner.id, leaf);
		const jws = await signRevoke({
			privateKey: strangerKeys.privateKey,
			header: { kid: stranger.id },
			certificateB64: leaf.certificateB64,
		});
		const res = await testRequest(`/api/acme/${seed.org.slug}/revoke-cert`, {
			method: "POST",
			headers: { "Content-Type": "application/jose+json" },
			body: jws,
		});
		expect(res.status).toBe(403);
		const problem = await res.json<{ type: string }>();
		expect(problem.type).toBe("urn:ietf:params:acme:error:unauthorized");
	});

	test("operator lists issued certs and revokes them", async () => {
		entitle();
		const eab = await AcmeService.createEab(seed.org.id, seed.masterUser.id);
		const account = await AcmeService.newAccount({
			orgSlug: seed.org.slug,
			kid: eab.kid,
			hmac_key: eab.hmac_key,
			jwk_thumbprint: "operator-thumb",
		});
		const leaf = await mintLeaf();
		const { certId } = await insertIssuedLeaf(account.id, leaf);

		const listed = await testRequest("/api/acme/certificates", {
			surface: "management",
			token: seed.masterUser.token,
		});
		expect(listed.status).toBe(200);
		const items = await listed.json<Array<{ id: string; status: string }>>();
		expect(items.some(item => item.id === certId && item.status === "valid")).toBe(true);

		const revoked = await testRequest(`/api/acme/certificates/${certId}/revoke`, {
			surface: "management",
			method: "POST",
			token: seed.masterUser.token,
			body: { reason: 4 },
		});
		expect(revoked.status).toBe(200);
		const body = await revoked.json<{ status: string; revoked_by: string; revocation_reason: number }>();
		expect(body.status).toBe("revoked");
		expect(body.revocation_reason).toBe(4);
		expect(body.revoked_by).toBe(`user:${seed.masterUser.id}`);

		const again = await testRequest(`/api/acme/certificates/${certId}/revoke`, {
			surface: "management",
			method: "POST",
			token: seed.masterUser.token,
			body: { reason: 0 },
		});
		expect(again.status).toBe(400);
	});
});
