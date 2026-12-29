import { afterEach, describe, expect, test } from "bun:test";

import { MockKMSClient, mintMockSessionJwt } from "../helpers/kms";

import { AppError } from "@/libs/errors";
import {
	decryptWithMachineSession,
	encryptWithMachineSession,
	getMachineSessionToken,
	invalidateMachineSession,
	MachineSessionBackoffError,
	machineSessionCacheSnapshotForTests,
	resetMachineSessionCacheForTests,
	setMachineSessionNowForTests,
	setMachineSessionReissueBackoffForTests,
} from "@/libs/kms/machine-session";

const originalIssueMachineSession = MockKMSClient.issueMachineSession;
const originalDecryptWithSession = MockKMSClient.decryptWithSession;
const originalEncryptWithSession = MockKMSClient.encryptWithSession;

afterEach(() => {
	MockKMSClient.issueMachineSession = originalIssueMachineSession;
	MockKMSClient.decryptWithSession = originalDecryptWithSession;
	MockKMSClient.encryptWithSession = originalEncryptWithSession;
	resetMachineSessionCacheForTests();
});

const ONE_USE_CERT_CALLS = 1_000;

describe("one-use certificate machine sessions", () => {
	test("does not retain cache entries across 1000 distinct certificate encryptions", async () => {
		const reusable = await getMachineSessionToken("org-1", "flagsmith-server-key");
		let issues = 0;
		MockKMSClient.issueMachineSession = async req => {
			issues += 1;
			return originalIssueMachineSession.call(MockKMSClient, req);
		};

		for (let i = 0; i < ONE_USE_CERT_CALLS; i++) {
			const certId = `cert-${i}`;
			const sealed = await encryptWithMachineSession(
				"org-1",
				certId,
				"-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----",
				`certificate:${certId}:system-key`,
			);
			expect(sealed.ciphertext).toBeTruthy();
		}

		expect(machineSessionCacheSnapshotForTests()).toEqual({
			size: 1,
			keys: ["org-1:flagsmith-server-key"],
			pendingKeys: [],
			backoffKeys: [],
		});
		expect(issues).toBe(ONE_USE_CERT_CALLS);
		expect(await getMachineSessionToken("org-1", "flagsmith-server-key")).toBe(reusable);
		expect(issues).toBe(ONE_USE_CERT_CALLS);
	});

	test("drops one-use sessions after encrypt and issuance failures", async () => {
		await getMachineSessionToken("org-1", "stable-app");
		let issues = 0;
		MockKMSClient.issueMachineSession = async req => {
			issues += 1;
			return originalIssueMachineSession.call(MockKMSClient, req);
		};
		MockKMSClient.encryptWithSession = async () => {
			throw Object.assign(new Error("unauthenticated"), { code: 16 });
		};

		for (let i = 0; i < ONE_USE_CERT_CALLS; i++) {
			await expect(
				encryptWithMachineSession("org-1", `cert-encrypt-fail-${i}`, "pem", "aad"),
			).rejects.toMatchObject({ code: 16 });
		}

		expect(machineSessionCacheSnapshotForTests()).toEqual({
			size: 1,
			keys: ["org-1:stable-app"],
			pendingKeys: [],
			backoffKeys: [],
		});
		// Auth failures still retry once, then leave no cooldown entry behind.
		expect(issues).toBe(ONE_USE_CERT_CALLS * 2);

		MockKMSClient.issueMachineSession = async () => {
			issues += 1;
			throw new AppError("miniKMS session is not available.", 503, "MINIKMS_SESSION_UNAVAILABLE");
		};
		const issuesBeforeIssuanceFailures = issues;
		for (let i = 0; i < ONE_USE_CERT_CALLS; i++) {
			await expect(
				encryptWithMachineSession("org-1", `cert-issue-fail-${i}`, "pem", "aad"),
			).rejects.toMatchObject({ code: "MINIKMS_SESSION_UNAVAILABLE" });
		}

		expect(machineSessionCacheSnapshotForTests()).toEqual({
			size: 1,
			keys: ["org-1:stable-app"],
			pendingKeys: [],
			backoffKeys: [],
		});
		expect(issues - issuesBeforeIssuanceFailures).toBe(ONE_USE_CERT_CALLS * 2);
		expect(await getMachineSessionToken("org-1", "stable-app")).toBeTruthy();
		expect(issues).toBe(issuesBeforeIssuanceFailures + ONE_USE_CERT_CALLS * 2);
	});
});

describe("machine session cache", () => {
	test("reuses a token that still has more than 60s remaining", async () => {
		let issues = 0;
		MockKMSClient.issueMachineSession = async req => {
			issues += 1;
			return originalIssueMachineSession.call(MockKMSClient, req);
		};
		const first = await getMachineSessionToken("org-1", "flagsmith-server-key");
		const second = await getMachineSessionToken("org-1", "flagsmith-server-key");
		expect(second).toBe(first);
		expect(issues).toBe(1);
	});

	test("reissues when the cached token is inside the 60s refresh skew", async () => {
		let issues = 0;
		MockKMSClient.issueMachineSession = async req => {
			issues += 1;
			const exp = Math.floor(Date.now() / 1000) + 30;
			return {
				sessionToken: mintMockSessionJwt({
					kind: "machine",
					org: req.orgId,
					app: req.appId,
					exp,
				}),
				expiresAt: String(exp),
				scopes: ["vault:read"],
			};
		};
		await getMachineSessionToken("org-1", "app-1");
		await getMachineSessionToken("org-1", "app-1");
		expect(issues).toBe(2);
	});

	test("deduplicates concurrent issuance for the same org and app", async () => {
		let started = 0;
		let release!: () => void;
		const gate = new Promise<void>(resolve => {
			release = resolve;
		});
		MockKMSClient.issueMachineSession = async req => {
			started += 1;
			await gate;
			return originalIssueMachineSession.call(MockKMSClient, req);
		};
		const first = getMachineSessionToken("org-1", "app-1");
		const second = getMachineSessionToken("org-1", "app-1");
		await Bun.sleep(20);
		expect(started).toBe(1);
		release();
		const [left, right] = await Promise.all([first, second]);
		expect(left).toBe(right);
		expect(started).toBe(1);
	});

	test("caches distinct tokens per org and app", async () => {
		const a = await getMachineSessionToken("org-1", "app-a");
		const b = await getMachineSessionToken("org-1", "app-b");
		expect(a).not.toBe(b);
	});
});

describe("machine session decrypt retry", () => {
	test("invalidates and reissues once after an unauthenticated decrypt", async () => {
		let issues = 0;
		let decrypts = 0;
		MockKMSClient.issueMachineSession = async req => {
			issues += 1;
			return originalIssueMachineSession.call(MockKMSClient, req);
		};
		MockKMSClient.decryptWithSession = async (...args) => {
			decrypts += 1;
			if (decrypts === 1) {
				throw Object.assign(new Error("unauthenticated"), { code: 16 });
			}
			return originalDecryptWithSession.call(MockKMSClient, ...args);
		};
		const sealed = await MockKMSClient.encrypt("org-1", "app-1", "plain", "aad");
		const opened = await decryptWithMachineSession(
			"org-1",
			"app-1",
			sealed.ciphertext,
			"aad",
			sealed.keyVersionId,
		);
		expect(opened.plaintext).toBe("plain");
		expect(decrypts).toBe(2);
		expect(issues).toBe(2);
	});

	test("retries once after MINIKMS_SESSION_UNAVAILABLE", async () => {
		let decrypts = 0;
		MockKMSClient.decryptWithSession = async (...args) => {
			decrypts += 1;
			if (decrypts === 1) {
				throw new AppError("miniKMS session is not available.", 503, "MINIKMS_SESSION_UNAVAILABLE");
			}
			return originalDecryptWithSession.call(MockKMSClient, ...args);
		};
		const sealed = await MockKMSClient.encrypt("org-1", "app-1", "plain", "aad");
		const opened = await decryptWithMachineSession(
			"org-1",
			"app-1",
			sealed.ciphertext,
			"aad",
			sealed.keyVersionId,
		);
		expect(opened.plaintext).toBe("plain");
		expect(decrypts).toBe(2);
	});

	test("does not retry a non-auth decrypt failure", async () => {
		let issues = 0;
		MockKMSClient.issueMachineSession = async req => {
			issues += 1;
			return originalIssueMachineSession.call(MockKMSClient, req);
		};
		MockKMSClient.decryptWithSession = async () => {
			throw new Error("ciphertext is corrupt");
		};
		const sealed = await MockKMSClient.encrypt("org-1", "app-1", "plain", "aad");
		await expect(
			decryptWithMachineSession("org-1", "app-1", sealed.ciphertext, "aad", sealed.keyVersionId),
		).rejects.toThrow("ciphertext is corrupt");
		expect(issues).toBe(1);
	});

	test("invalidateMachineSession forces a new issue", async () => {
		let issues = 0;
		MockKMSClient.issueMachineSession = async req => {
			issues += 1;
			return originalIssueMachineSession.call(MockKMSClient, req);
		};
		await getMachineSessionToken("org-1", "app-1");
		invalidateMachineSession("org-1", "app-1");
		await getMachineSessionToken("org-1", "app-1");
		expect(issues).toBe(2);
	});

	test("delayed retryable decrypt failure does not evict a newer cached machine session", async () => {
		let issues = 0;
		MockKMSClient.issueMachineSession = async req => {
			issues += 1;
			const exp = Math.floor(Date.now() / 1000) + 3600;
			return {
				sessionToken: mintMockSessionJwt({
					kind: "machine",
					org: req.orgId,
					app: req.appId,
					exp,
					jti: `issue-${issues}`,
				}),
				expiresAt: String(exp),
				scopes: ["vault:read"],
			};
		};

		let firstToken: string | undefined;
		let firstDecryptWaiting = false;
		let releaseFirstDecrypt!: () => void;
		const firstDecryptHold = new Promise<void>(resolve => {
			releaseFirstDecrypt = resolve;
		});
		let firstDecryptEntered!: () => void;
		const firstDecryptEnteredGate = new Promise<void>(resolve => {
			firstDecryptEntered = resolve;
		});

		MockKMSClient.decryptWithSession = async (...args) => {
			const sessionToken = args[5] as string;
			if (firstToken === undefined) {
				firstToken = sessionToken;
			}
			if (sessionToken === firstToken) {
				if (!firstDecryptWaiting) {
					firstDecryptWaiting = true;
					firstDecryptEntered();
					await firstDecryptHold;
				}
				throw Object.assign(new Error("unauthenticated"), { code: 16 });
			}
			return originalDecryptWithSession.call(MockKMSClient, ...args);
		};

		const sealed = await MockKMSClient.encrypt("org-1", "app-1", "plain", "aad");
		const delayed = decryptWithMachineSession(
			"org-1",
			"app-1",
			sealed.ciphertext,
			"aad",
			sealed.keyVersionId,
		);
		await firstDecryptEnteredGate;
		expect(issues).toBe(1);

		const opened = await decryptWithMachineSession(
			"org-1",
			"app-1",
			sealed.ciphertext,
			"aad",
			sealed.keyVersionId,
		);
		expect(opened.plaintext).toBe("plain");
		expect(issues).toBe(2);
		const newer = await getMachineSessionToken("org-1", "app-1");
		expect(issues).toBe(2);

		releaseFirstDecrypt();
		const delayedOpened = await delayed;
		expect(delayedOpened.plaintext).toBe("plain");
		expect(issues).toBe(2);
		expect(await getMachineSessionToken("org-1", "app-1")).toBe(newer);
		expect(issues).toBe(2);
	});

	test("does not reissue in a tight loop after a failed auth retry", async () => {
		setMachineSessionReissueBackoffForTests(60_000);
		let issues = 0;
		MockKMSClient.issueMachineSession = async req => {
			issues += 1;
			return originalIssueMachineSession.call(MockKMSClient, req);
		};
		MockKMSClient.decryptWithSession = async () => {
			throw Object.assign(new Error("unauthenticated"), { code: 16 });
		};
		const sealed = await MockKMSClient.encrypt("org-1", "app-1", "plain", "aad");
		await expect(
			decryptWithMachineSession("org-1", "app-1", sealed.ciphertext, "aad", sealed.keyVersionId),
		).rejects.toMatchObject({ code: 16 });
		expect(issues).toBe(2);
		await expect(
			decryptWithMachineSession("org-1", "app-1", sealed.ciphertext, "aad", sealed.keyVersionId),
		).rejects.toBeInstanceOf(MachineSessionBackoffError);
		expect(issues).toBe(2);
	});

	test("blocked calls during backoff do not extend the original deadline", async () => {
		let now = 1_000_000;
		setMachineSessionNowForTests(() => now);
		setMachineSessionReissueBackoffForTests(1_000);
		let issues = 0;
		MockKMSClient.issueMachineSession = async req => {
			issues += 1;
			return originalIssueMachineSession.call(MockKMSClient, req);
		};
		MockKMSClient.decryptWithSession = async () => {
			throw Object.assign(new Error("unauthenticated"), { code: 16 });
		};
		const sealed = await MockKMSClient.encrypt("org-1", "app-1", "plain", "aad");
		await expect(
			decryptWithMachineSession("org-1", "app-1", sealed.ciphertext, "aad", sealed.keyVersionId),
		).rejects.toMatchObject({ code: 16 });
		expect(issues).toBe(2);

		now += 400;
		for (let i = 0; i < 5; i++) {
			await expect(
				decryptWithMachineSession("org-1", "app-1", sealed.ciphertext, "aad", sealed.keyVersionId),
			).rejects.toBeInstanceOf(MachineSessionBackoffError);
			now += 100;
		}
		expect(issues).toBe(2);

		now = 1_001_000;
		MockKMSClient.decryptWithSession = originalDecryptWithSession;
		const opened = await decryptWithMachineSession(
			"org-1",
			"app-1",
			sealed.ciphertext,
			"aad",
			sealed.keyVersionId,
		);
		expect(opened.plaintext).toBe("plain");
		expect(issues).toBe(3);
	});

	test("a mapped MINIKMS_SESSION_UNAVAILABLE from issuance is retried and starts backoff", async () => {
		setMachineSessionReissueBackoffForTests(60_000);
		let issues = 0;
		MockKMSClient.issueMachineSession = async () => {
			issues += 1;
			throw new AppError("miniKMS session is not available.", 503, "MINIKMS_SESSION_UNAVAILABLE");
		};
		const sealed = await MockKMSClient.encrypt("org-1", "app-1", "plain", "aad");
		await expect(
			decryptWithMachineSession("org-1", "app-1", sealed.ciphertext, "aad", sealed.keyVersionId),
		).rejects.toMatchObject({ code: "MINIKMS_SESSION_UNAVAILABLE" });
		expect(issues).toBe(2);
		await expect(
			decryptWithMachineSession("org-1", "app-1", sealed.ciphertext, "aad", sealed.keyVersionId),
		).rejects.toBeInstanceOf(MachineSessionBackoffError);
		expect(issues).toBe(2);
	});
});
