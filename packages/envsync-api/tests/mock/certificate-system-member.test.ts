import { createPrivateKey, createPublicKey, createVerify, generateKeyPairSync } from "node:crypto";

import { afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";

import { CacheKeys } from "@/helpers/cache-keys";
import { CacheClient } from "@/libs/cache";
import { DB } from "@/libs/db";
import { CertificateService } from "@/services/certificate.service";
import { SystemCertificateProvisioningService } from "@/services/system-certificate-provisioning.service";
import { seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { MockKMSClient, resetVaultStore } from "../helpers/kms";

let seed: SeedOrgResult;

beforeAll(async () => {
	seed = await seedOrg();
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
	});
	await CertificateService.initOrgCA(seed.org.id, "System CSR Org", seed.masterUser.id);
});

afterEach(() => {
	resetVaultStore();
});

function pemBody(pem: string, label: string): Buffer {
	const match = pem.match(new RegExp(`-----BEGIN ${label}-----([\\s\\S]*?)-----END ${label}-----`));
	if (!match) {
		throw new Error(`missing ${label} PEM block`);
	}
	return Buffer.from(match[1].replace(/\s+/g, ""), "base64");
}

function derRead(buf: Buffer, offset = 0): { tag: number; value: Buffer; end: number } {
	const tag = buf[offset];
	let len = buf[offset + 1];
	let header = 2;
	if (len & 0x80) {
		const n = len & 0x7f;
		len = 0;
		for (let i = 0; i < n; i++) {
			len = (len << 8) | buf[offset + 2 + i];
		}
		header = 2 + n;
	}
	const start = offset + header;
	const end = start + len;
	return { tag, value: buf.subarray(start, end), end };
}

function derChildren(seq: Buffer): Buffer[] {
	const items: Buffer[] = [];
	let offset = 0;
	while (offset < seq.length) {
		const { end } = derRead(seq, offset);
		items.push(seq.subarray(offset, end));
		offset = end;
	}
	return items;
}

function assertValidMemberCsr(csrPem: string, email: string, orgId: string, role: string) {
	expect(csrPem).toContain("-----BEGIN CERTIFICATE REQUEST-----");
	expect(csrPem).toContain("-----END CERTIFICATE REQUEST-----");

	const der = pemBody(csrPem, "CERTIFICATE REQUEST");
	const outer = derRead(der);
	expect(outer.tag).toBe(0x30);
	const [infoTlv, , sigTlv] = derChildren(outer.value);
	expect(infoTlv).toBeDefined();
	expect(sigTlv).toBeDefined();

	const info = derRead(infoTlv);
	expect(info.tag).toBe(0x30);
	const subjectBytes = info.value.toString("utf8");
	expect(subjectBytes).toContain(email);
	expect(subjectBytes).toContain(orgId);
	expect(subjectBytes).toContain(role);

	const infoChildren = derChildren(info.value);
	const spkiTlv = infoChildren[2];
	const publicKey = createPublicKey({ key: spkiTlv, format: "der", type: "spki" });

	const sig = derRead(sigTlv);
	expect(sig.tag).toBe(0x03);
	expect(sig.value[0]).toBe(0);
	const signature = sig.value.subarray(1);

	const verify = createVerify("SHA256");
	verify.update(infoTlv);
	expect(verify.verify({ key: publicKey, dsaEncoding: "der" }, signature)).toBe(true);
}

describe("CertificateService system member CSR", () => {
	test("persists a caller-held key when miniKMS returns an empty keyPem", async () => {
		const original = MockKMSClient.issueMemberCert.bind(MockKMSClient);
		const issue = spyOn(MockKMSClient, "issueMemberCert").mockImplementation(
			async (...args: Parameters<typeof MockKMSClient.issueMemberCert>) => {
				const result = await original(...args);
				return { ...result, keyPem: "" };
			},
		);

		try {
			const cert = await CertificateService.issueMemberCert({
				org_id: seed.org.id,
				target_user_id: seed.masterUser.id,
				target_email: seed.masterUser.email,
				issued_by_user_id: seed.masterUser.id,
				envsync_pki_role: "master",
				is_system_generated: true,
				persist_private_key: true,
			});

			expect(issue).toHaveBeenCalledTimes(1);
			const csrPem = issue.mock.calls[0]?.[4];
			expect(typeof csrPem).toBe("string");
			assertValidMemberCsr(csrPem as string, seed.masterUser.email, seed.org.id, "master");

			expect(cert.encrypted_key_pem).toBeTruthy();
			expect(cert.encrypted_key_pem).toStartWith("KMS:v1:");

			const stored = await (await DB.getInstance())
				.selectFrom("org_certificates")
				.select(["encrypted_key_pem"])
				.where("id", "=", cert.id)
				.executeTakeFirstOrThrow();
			expect(stored.encrypted_key_pem).toBeTruthy();

			const proof = await CertificateService.loadSystemMemberProof(seed.org.id, seed.masterUser.id);
			expect(proof).not.toBeNull();
			expect(proof!.certPem).toContain("BEGIN CERTIFICATE");
			expect(proof!.serialHex).toBe(cert.serial_hex);
			createPrivateKey(proof!.keyPem);
		} finally {
			issue.mockRestore();
		}
	});

	test("persists the caller-held key even when miniKMS returns a different keyPem", async () => {
		const unrelated = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({
			type: "pkcs8",
			format: "pem",
		});
		const original = MockKMSClient.issueMemberCert.bind(MockKMSClient);
		const issue = spyOn(MockKMSClient, "issueMemberCert").mockImplementation(
			async (...args: Parameters<typeof MockKMSClient.issueMemberCert>) => {
				const result = await original(...args);
				return { ...result, keyPem: unrelated.toString() };
			},
		);

		try {
			const member = await seedUser(seed.org.id, seed.roles.developer.id, {
				email: "csr-sticky-key@example.com",
			});
			const cert = await CertificateService.issueMemberCert({
				org_id: seed.org.id,
				target_user_id: member.id,
				target_email: member.email,
				issued_by_user_id: seed.masterUser.id,
				envsync_pki_role: "member",
				is_system_generated: true,
				persist_private_key: true,
			});

			const csrPem = issue.mock.calls[0]?.[4] as string;
			assertValidMemberCsr(csrPem, member.email, seed.org.id, "member");
			const der = pemBody(csrPem, "CERTIFICATE REQUEST");
			const outer = derRead(der);
			const [infoTlv] = derChildren(outer.value);
			const info = derRead(infoTlv);
			const spkiTlv = derChildren(info.value)[2];
			const csrPublic = createPublicKey({ key: spkiTlv, format: "der", type: "spki" });

			const proof = await CertificateService.loadSystemMemberProof(seed.org.id, member.id);
			expect(proof).not.toBeNull();
			expect(proof!.serialHex).toBe(cert.serial_hex);
			const heldPublic = createPublicKey(proof!.keyPem);
			expect(heldPublic.export({ type: "spki", format: "der" })).toEqual(
				csrPublic.export({ type: "spki", format: "der" }),
			);
			expect(proof!.keyPem).not.toBe(unrelated.toString());
		} finally {
			issue.mockRestore();
		}
	});

	test("auth repair issues a CSR-backed cert when the latest system cert has no key", async () => {
		const member = await seedUser(seed.org.id, seed.roles.developer.id, {
			email: "csr-repair@example.com",
		});
		const keyless = await CertificateService.issueMemberCert({
			org_id: seed.org.id,
			target_user_id: member.id,
			target_email: member.email,
			issued_by_user_id: seed.masterUser.id,
			envsync_pki_role: "member",
			is_system_generated: true,
			persist_private_key: true,
		});
		const db = await DB.getInstance();
		await db
			.updateTable("org_certificates")
			.set({ encrypted_key_pem: null, updated_at: new Date() })
			.where("id", "=", keyless.id)
			.execute();
		expect(await CertificateService.loadSystemMemberProof(seed.org.id, member.id)).toBeNull();

		const repaired = await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
			member.id,
			seed.org.id,
			seed.roles.developer.id,
		);
		if (!repaired) {
			throw new Error("expected a repaired certificate");
		}
		expect(repaired.id).not.toBe(keyless.id);
		expect(repaired.encrypted_key_pem).toBeTruthy();
		const proof = await CertificateService.loadSystemMemberProof(seed.org.id, member.id);
		expect(proof).not.toBeNull();
		expect(proof!.serialHex).toBe(repaired.serial_hex);
		createPrivateKey(proof!.keyPem);
	});

	test("manual issue does not send csr_pem and stores a null private key", async () => {
		const member = await seedUser(seed.org.id, seed.roles.developer.id, {
			email: "manual-csr@example.com",
		});
		const issue = spyOn(MockKMSClient, "issueMemberCert");

		try {
			const cert = await CertificateService.issueMemberCert({
				org_id: seed.org.id,
				target_user_id: member.id,
				target_email: member.email,
				issued_by_user_id: seed.masterUser.id,
				envsync_pki_role: "member",
				is_system_generated: false,
				persist_private_key: false,
			});

			expect(issue).toHaveBeenCalledTimes(1);
			expect(issue.mock.calls[0]?.[4]).toBeUndefined();
			expect(cert.encrypted_key_pem ?? null).toBeNull();
			expect(cert.key_pem).toContain("BEGIN");

			const stored = await (await DB.getInstance())
				.selectFrom("org_certificates")
				.select(["encrypted_key_pem", "is_system_generated"])
				.where("id", "=", cert.id)
				.executeTakeFirstOrThrow();
			expect(stored.is_system_generated).toBe(false);
			expect(stored.encrypted_key_pem).toBeNull();
		} finally {
			issue.mockRestore();
		}
	});

	test("provisioned existence is cached until issue, rotation, or revocation", async () => {
		const member = await seedUser(seed.org.id, seed.roles.developer.id, {
			email: "cache-invalidate@example.com",
		});
		const provisioned = await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
			member.id,
			seed.org.id,
			seed.roles.developer.id,
		);
		expect(provisioned?.encrypted_key_pem).toBeTruthy();
		expect(await CacheClient.get(CacheKeys.systemMemberCertProvisioned(seed.org.id, member.id))).toBe(
			"true",
		);

		const original = CertificateService.getLatestActiveSystemMemberCert;
		let lookups = 0;
		const lookup = spyOn(CertificateService, "getLatestActiveSystemMemberCert").mockImplementation(
			async (orgId: string, userId: string) => {
				lookups += 1;
				return original(orgId, userId);
			},
		);

		try {
			await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
				member.id,
				seed.org.id,
				seed.roles.developer.id,
			);
			expect(lookups).toBe(0);

			await expect(
				CertificateService.revokeCert(provisioned!.serial_hex, seed.org.id, 0),
			).rejects.toThrow("System-generated certificates cannot be modified");
			await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
				member.id,
				seed.org.id,
				seed.roles.developer.id,
			);
			expect(lookups).toBe(0);

			const manual = await CertificateService.issueMemberCert({
				org_id: seed.org.id,
				target_user_id: member.id,
				target_email: member.email,
				issued_by_user_id: seed.masterUser.id,
				envsync_pki_role: "member",
				is_system_generated: false,
				persist_private_key: false,
			});
			await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
				member.id,
				seed.org.id,
				seed.roles.developer.id,
			);
			expect(lookups).toBe(1);

			lookups = 0;
			await CertificateService.renewCert({
				id: manual.id,
				org_id: seed.org.id,
				user_id: seed.masterUser.id,
				revoke_previous: true,
				reason: 1,
			});
			await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
				member.id,
				seed.org.id,
				seed.roles.developer.id,
			);
			expect(lookups).toBe(1);

			lookups = 0;
			const revoked = await CertificateService.issueMemberCert({
				org_id: seed.org.id,
				target_user_id: member.id,
				target_email: member.email,
				issued_by_user_id: seed.masterUser.id,
				envsync_pki_role: "member",
				is_system_generated: false,
				persist_private_key: false,
			});
			const other = await seedUser(seed.org.id, seed.roles.developer.id, {
				email: "cache-other-user@example.com",
			});
			await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
				member.id,
				seed.org.id,
				seed.roles.developer.id,
			);
			await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
				other.id,
				seed.org.id,
				seed.roles.developer.id,
			);
			expect(lookups).toBe(2);

			lookups = 0;
			await CertificateService.revokeCert(revoked.serial_hex, seed.org.id, 1);
			await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
				other.id,
				seed.org.id,
				seed.roles.developer.id,
			);
			expect(lookups).toBe(0);
			await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
				member.id,
				seed.org.id,
				seed.roles.developer.id,
			);
			expect(lookups).toBe(1);
		} finally {
			lookup.mockRestore();
		}
	});
});
