import { createPrivateKey } from "node:crypto";

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";

import { MockKMSClient } from "../helpers/kms";
import {
	createRealKmsClientWithTransport,
	metadataValue,
} from "../helpers/real-kms-transport";
import { seedOrg, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";

import type { IssueMachineSessionRequest } from "@/libs/kms/client";
import {
	captureInboundKmsProof,
	currentInboundKmsProof,
	FORWARDED_ACCESS_TOKEN_METADATA_KEY,
	FORWARDED_DPOP_METADATA_KEY,
	runWithInboundKmsProof,
} from "@/libs/kms/request-proof";
import {
	encryptWithMachineSession,
	resetMachineSessionCacheForTests,
} from "@/libs/kms/machine-session";
import { CertificateService } from "@/services/certificate.service";

const CERT_ID = "cert-system-1";
const ORG_ID = "org-onboard";

function jwtPayload(token: string): Record<string, unknown> {
	const part = token.split(".")[1] ?? "";
	return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
}

describe("encryptWithMachineSession", () => {
	const originalIssue = MockKMSClient.issueMachineSession;
	const originalEncrypt = MockKMSClient.encrypt;
	const originalEncryptWithSession = MockKMSClient.encryptWithSession;

	afterEach(() => {
		MockKMSClient.issueMachineSession = originalIssue;
		MockKMSClient.encrypt = originalEncrypt;
		MockKMSClient.encryptWithSession = originalEncryptWithSession;
		resetMachineSessionCacheForTests();
	});

	test("mints a KindMachine session for the certificate id and does not call KindService encrypt", async () => {
		const issues: IssueMachineSessionRequest[] = [];
		let kindServiceEncrypts = 0;
		const sessionEncrypts: { appId: string; token: string }[] = [];
		MockKMSClient.issueMachineSession = async req => {
			issues.push({ ...req, scopes: req.scopes ? [...req.scopes] : undefined });
			return originalIssue.call(MockKMSClient, req);
		};
		MockKMSClient.encrypt = async (...args) => {
			kindServiceEncrypts += 1;
			return originalEncrypt.call(MockKMSClient, ...args);
		};
		MockKMSClient.encryptWithSession = async (orgId, appId, plaintext, aad, sessionToken) => {
			sessionEncrypts.push({ appId, token: sessionToken });
			return originalEncrypt.call(MockKMSClient, orgId, appId, plaintext, aad);
		};

		const sealed = await encryptWithMachineSession(ORG_ID, CERT_ID, "-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----", `certificate:${CERT_ID}:system-key`);

		expect(kindServiceEncrypts).toBe(0);
		expect(issues).toEqual([
			{ orgId: ORG_ID, appId: CERT_ID, scopes: ["vault:write"] },
		]);
		expect(issues[0]?.envId).toBeUndefined();
		expect(sessionEncrypts).toHaveLength(1);
		expect(sessionEncrypts[0]?.appId).toBe(CERT_ID);
		const claims = jwtPayload(sessionEncrypts[0]?.token ?? "");
		expect(claims.kind).toBe("machine");
		expect(claims.app).toBe(CERT_ID);
		expect(claims.env ?? "").toBe("");
		expect(claims.scopes).toEqual(["vault:write"]);
		expect(sealed.ciphertext).toBeTruthy();
		expect(sealed.keyVersionId).toBeTruthy();
	});
});

describe("KMSClient.encryptWithSession omitInboundProof", () => {
	const clients: Array<{ close: () => void }> = [];

	afterEach(() => {
		while (clients.length > 0) {
			clients.pop()?.close();
		}
	});

	test("omits DPoP and the access token when no inbound Atrium token is present", async () => {
		expect(currentInboundKmsProof()).toBeUndefined();
		const transport = createRealKmsClientWithTransport(call => {
			if (call.method === "Encrypt") {
				return { ciphertext: "Y2lwaGVy", key_version_id: "kv-machine" };
			}
			return {};
		});
		clients.push(transport);

		const sealed = await transport.client.encryptWithSession(
			ORG_ID,
			CERT_ID,
			"private-key",
			`certificate:${CERT_ID}:system-key`,
			"machine-session-token",
		);
		expect(sealed).toEqual({ ciphertext: "Y2lwaGVy", keyVersionId: "kv-machine" });

		const encryptCalls = transport.calls.filter(call => call.method === "Encrypt");
		expect(encryptCalls).toHaveLength(1);
		const call = encryptCalls[0];
		expect(call?.request.tenant_id).toBe(ORG_ID);
		expect(call?.request.scope_id).toBe(CERT_ID);
		expect(metadataValue(call!.metadata, "authorization")).toBe("Bearer machine-session-token");
		expect(call!.metadata.get(FORWARDED_DPOP_METADATA_KEY)).toEqual([]);
		expect(call!.metadata.get(FORWARDED_ACCESS_TOKEN_METADATA_KEY)).toEqual([]);
	});

	test("still omits an inbound Atrium proof on the machine-session encrypt", async () => {
		const transport = createRealKmsClientWithTransport(call => {
			if (call.method === "Encrypt") {
				return { ciphertext: "Y2lwaGVy", key_version_id: "kv-machine" };
			}
			return {};
		});
		clients.push(transport);
		const proof = captureInboundKmsProof({
			dpopHeader: "dpop-proof-bytes",
			credential: "Bearer atrium-access-token",
		});
		await runWithInboundKmsProof(proof, async () => {
			await transport.client.encryptWithSession(ORG_ID, CERT_ID, "private-key", "aad", "machine-session-token");
		});
		const call = transport.calls.find(entry => entry.method === "Encrypt");
		expect(metadataValue(call!.metadata, "authorization")).toBe("Bearer machine-session-token");
		expect(call!.metadata.get(FORWARDED_DPOP_METADATA_KEY)).toEqual([]);
		expect(call!.metadata.get(FORWARDED_ACCESS_TOKEN_METADATA_KEY)).toEqual([]);
		expect(metadataValue(call!.metadata, "x-envsync-request-id")).toBe(proof.requestId);
	});
});

describe("system certificate encrypt during onboarding", () => {
	let seed: SeedOrgResult;
	const originalIssue = MockKMSClient.issueMachineSession;
	const originalEncrypt = MockKMSClient.encrypt;
	const originalEncryptWithSession = MockKMSClient.encryptWithSession;

	beforeAll(async () => {
		seed = await seedOrg();
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		await CertificateService.initOrgCA(seed.org.id, "Onboard KMS Org", seed.masterUser.id);
	});

	afterEach(() => {
		MockKMSClient.issueMachineSession = originalIssue;
		MockKMSClient.encrypt = originalEncrypt;
		MockKMSClient.encryptWithSession = originalEncryptWithSession;
		resetMachineSessionCacheForTests();
	});

	afterAll(() => {
		resetMachineSessionCacheForTests();
	});

	test("issueMemberCert does not encrypt the system key with the KindService bootstrap session", async () => {
		const issues: IssueMachineSessionRequest[] = [];
		let kindServiceEncrypts = 0;
		const sessionScopes: string[][] = [];
		MockKMSClient.issueMachineSession = async req => {
			issues.push({ ...req, scopes: req.scopes ? [...req.scopes] : undefined });
			return originalIssue.call(MockKMSClient, req);
		};
		MockKMSClient.encrypt = async (...args) => {
			kindServiceEncrypts += 1;
			return originalEncrypt.call(MockKMSClient, ...args);
		};
		MockKMSClient.encryptWithSession = async (orgId, appId, plaintext, aad, sessionToken) => {
			const claims = jwtPayload(sessionToken);
			sessionScopes.push((claims.scopes as string[] | undefined) ?? []);
			expect(claims.kind).toBe("machine");
			expect(claims.app).toBe(appId);
			expect(claims.env ?? "").toBe("");
			return originalEncrypt.call(MockKMSClient, orgId, appId, plaintext, aad);
		};

		const cert = await CertificateService.issueMemberCert({
			org_id: seed.org.id,
			target_user_id: seed.masterUser.id,
			target_email: seed.masterUser.email,
			issued_by_user_id: seed.masterUser.id,
			envsync_pki_role: "master",
			is_system_generated: true,
			persist_private_key: true,
			metadata: { issued_source: "hosted_signup" },
		});

		expect(kindServiceEncrypts).toBe(0);
		expect(issues).toHaveLength(1);
		expect(issues[0]).toEqual({
			orgId: seed.org.id,
			appId: cert.id,
			scopes: ["vault:write"],
		});
		expect(issues[0]?.envId).toBeUndefined();
		expect(sessionScopes).toEqual([["vault:write"]]);
		expect(cert.encrypted_key_pem).toStartWith("KMS:v1:");

		const proof = await CertificateService.loadSystemMemberProof(seed.org.id, seed.masterUser.id);
		expect(proof).not.toBeNull();
		expect(proof!.serialHex).toBe(cert.serial_hex);
		createPrivateKey(proof!.keyPem);
	});
});
