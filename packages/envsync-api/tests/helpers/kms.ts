/**
 * Mock KMS client for unit tests.
 * Performs real AES-256-GCM encryption/decryption using Node.js crypto,
 * ensuring correct roundtrip behavior without requiring a running miniKMS server.
 *
 * Also provides in-memory VaultService and SessionService mocks.
 */
import {
	createCipheriv,
	createDecipheriv,
	createHash,
	randomBytes,
	randomUUID,
} from "node:crypto";

import type {
	VaultWriteRequest,
	VaultWriteResult,
	VaultReadRequest,
	VaultReadResult,
	VaultListEntry,
	VaultVersionEntry,
	VaultBatchReadRequest,
	VaultBatchReadItemResult,
	CreateSessionManagedRequest,
	CreateSessionByCertRequest,
	CreateSessionResult,
	IssueMachineSessionRequest,
	SessionChallenge,
	ValidateSessionResult,
	TenantWrappingProvider,
	RewrapTarget,
	KeyInfoResult,
	CreateDataKeyResult,
	RotateDataKeyResult,
	ReEncryptResult,
} from "@/libs/kms/client";
import { AppError } from "@/libs/errors";

export const KMS_CONFIG_SCOPE_ID = "__kms_config__";

let tenantWrappingProvider: TenantWrappingProvider | null = null;
let mockSupportsTenantRewrap = false;
let mockRewrapImpl: ((input: { tenantId: string; target: RewrapTarget; allowRootUnwrap?: boolean }) => Promise<void>) | null = null;
let mockClearImpl: ((tenantId: string) => Promise<void>) | null = null;
let mockSetWrappingImpl: ((input: { tenantId: string; kek: Buffer; kekVersion: number; allowRootUnwrap?: boolean }) => Promise<void>) | null = null;

type TenantWrapState = { kek: Buffer; allowRootUnwrap: boolean };
const tenantWrapState = new Map<string, TenantWrapState>();

export function setMockKmsTenantRewrap(options: {
	supports?: boolean;
	rewrap?: typeof mockRewrapImpl;
	clear?: typeof mockClearImpl;
	setWrapping?: typeof mockSetWrappingImpl;
}) {
	if (options.supports !== undefined) {
		mockSupportsTenantRewrap = options.supports;
	}
	if (options.rewrap !== undefined) {
		mockRewrapImpl = options.rewrap;
	}
	if (options.clear !== undefined) {
		mockClearImpl = options.clear;
	}
	if (options.setWrapping !== undefined) {
		mockSetWrappingImpl = options.setWrapping;
	}
}

export function resetMockKmsTenantWrapping() {
	tenantWrappingProvider = null;
	mockSupportsTenantRewrap = false;
	mockRewrapImpl = null;
	mockClearImpl = null;
	mockSetWrappingImpl = null;
	tenantWrapState.clear();
}

export function getMockTenantWrapping(tenantId: string): TenantWrapState | null {
	return tenantWrapState.get(tenantId) ?? null;
}

export function mintMockSessionJwt(claims: Record<string, unknown>): string {
	const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
	const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
	return `${header}.${payload}.sig`;
}

async function decryptAes(
	orgId: string,
	appId: string,
	ciphertext: string,
	aad: string,
	keyVersionId: string,
): Promise<{ plaintext: string }> {
	await beforeTenantOp(orgId, appId);
	const stored = keyVersionStore.get(keyVersionId);
	const wrap = appId === KMS_CONFIG_SCOPE_ID ? undefined : tenantWrapState.get(orgId);
	const wrapping = stored?.wrapping ?? "root";
	if (wrapping === "root" && wrap?.kek && !wrap.allowRootUnwrap) {
		throw new Error("root-wrapped DEK is unreadable without allow_root_unwrap");
	}
	if (wrapping === "tenant" && !wrap?.kek) {
		throw new Error("tenant-wrapped DEK is unreadable without tenant KEK");
	}
	const key = wrapping === "tenant" && wrap?.kek
		? deriveKekKey(orgId, appId, wrap.kek)
		: deriveTestKey(orgId, appId);
	const combined = Buffer.from(ciphertext, "base64");

	const iv = combined.subarray(0, 12);
	const authTag = combined.subarray(12, 28);
	const encrypted = combined.subarray(28);

	const decipher = createDecipheriv("aes-256-gcm", key, iv);
	decipher.setAAD(Buffer.from(aad, "utf-8"));
	decipher.setAuthTag(authTag);

	const decrypted = Buffer.concat([
		decipher.update(encrypted),
		decipher.final(),
	]);

	return { plaintext: decrypted.toString("utf-8") };
}

async function beforeTenantOp(orgId: string, scopeId: string): Promise<void> {
	if (scopeId === KMS_CONFIG_SCOPE_ID) {
		return;
	}
	if (!tenantWrappingProvider) {
		return;
	}
	await tenantWrappingProvider({ orgId, scopeId });
}

/**
 * Derive a deterministic 256-bit key from org+app IDs (test-only).
 * NOT cryptographically meaningful — just ensures consistent encrypt/decrypt.
 */
function deriveTestKey(orgId: string, appId: string): Buffer {
	return createHash("sha256")
		.update(`mock-kms-key:${orgId}:${appId}`)
		.digest();
}

function deriveKekKey(orgId: string, appId: string, kek: Buffer): Buffer {
	return createHash("sha256")
		.update(kek)
		.update(`:${orgId}:${appId}`)
		.digest();
}

/**
 * In-memory store for key version IDs → metadata.
 * Allows the mock to track which key was used for encryption.
 */
const keyVersionStore = new Map<string, { orgId: string; appId: string; wrapping: "root" | "tenant" }>();

// ── PKI in-memory state ─────────────────────────────────────────────

interface PKICert {
	serialHex: string;
	orgId: string;
	certType: "org_ca" | "member" | "leaf";
	revoked: boolean;
	revokedAt: string;
}

const orgCAs = new Map<string, { certPem: string; serialHex: string }>();
const pkiCerts = new Map<string, PKICert>();

function nextSerial(): string {
	return randomBytes(8).toString("hex");
}

const MOCK_ROOT_CA_PEM =
	"-----BEGIN CERTIFICATE-----\nMOCKROOTCA\n-----END CERTIFICATE-----";

function mockCertPem(cn: string): string {
	return `-----BEGIN CERTIFICATE-----\nMOCK-CERT:${cn}\n-----END CERTIFICATE-----`;
}

function mockKeyPem(): string {
	return `-----BEGIN EC PRIVATE KEY-----\nMOCK-KEY-${randomUUID().slice(0, 8)}\n-----END EC PRIVATE KEY-----`;
}

/** Register a leaf so mock miniKMS `revokeCert` can find it. */
export function registerMockPkiLeaf(serialHex: string, orgId: string): void {
	pkiCerts.set(serialHex, {
		serialHex,
		orgId,
		certType: "leaf",
		revoked: false,
		revokedAt: "",
	});
}

/** Reset all PKI state between tests */
export function resetPKI(): void {
	orgCAs.clear();
	pkiCerts.clear();
}

// ── Vault service in-memory state ───────────────────────────────────

const vaultStore = new Map<string, { value: Buffer; version: number; createdBy: string; createdAt: number }>();

let mockVaultSessionFactory: (() => Promise<string>) | null = null;

export function setMockVaultSessionFactory(factory: (() => Promise<string>) | null) {
	mockVaultSessionFactory = factory;
}

export function resetMockVaultSessionFactory() {
	mockVaultSessionFactory = null;
}

export async function mockGetVaultSessionToken(_memberId: string, _orgId: string): Promise<string> {
	if (mockVaultSessionFactory) {
		return mockVaultSessionFactory();
	}
	return "mock-session-token";
}

function vaultKey(orgId: string, scopeId: string, entryType: string, key: string, envTypeId?: string): string {
	return `${orgId}:${scopeId}:${entryType}:${envTypeId || ""}:${key}`;
}

function assertMinikmsEntryType(entryType: string) {
	if (entryType === "env" || entryType === "secret" || entryType === "gpg") return;
	const err = new Error("INVALID_ARGUMENT: entry_type must be one of env, secret, or gpg") as Error & { code: number };
	err.code = 3;
	throw err;
}

/** Reset all in-memory vault data between tests */
export function resetVaultStore(): void {
	vaultStore.clear();
	mockVaultSessionFactory = null;
}

export const MockKMSClient = {
	getInstance: async () => MockKMSClient,

	setTenantWrappingProvider(fn: TenantWrappingProvider | null) {
		tenantWrappingProvider = fn;
	},

	supportsTenantRewrap() {
		return mockSupportsTenantRewrap;
	},

	async encrypt(
		orgId: string,
		appId: string,
		plaintext: string,
		aad: string,
	): Promise<{ ciphertext: string; keyVersionId: string }> {
		await beforeTenantOp(orgId, appId);
		const wrap = appId === KMS_CONFIG_SCOPE_ID ? undefined : tenantWrapState.get(orgId);
		const wrapping: "root" | "tenant" = wrap?.kek ? "tenant" : "root";
		const key = wrapping === "tenant" && wrap?.kek
			? deriveKekKey(orgId, appId, wrap.kek)
			: deriveTestKey(orgId, appId);
		const iv = randomBytes(12);
		const cipher = createCipheriv("aes-256-gcm", key, iv);
		cipher.setAAD(Buffer.from(aad, "utf-8"));

		const encrypted = Buffer.concat([
			cipher.update(plaintext, "utf-8"),
			cipher.final(),
		]);
		const authTag = cipher.getAuthTag();

		// Format: iv(12) + authTag(16) + ciphertext
		const combined = Buffer.concat([iv, authTag, encrypted]);
		const ciphertext = combined.toString("base64");

		const keyVersionId = `mock-v1-${randomUUID().slice(0, 8)}`;
		keyVersionStore.set(keyVersionId, { orgId, appId, wrapping });

		return { ciphertext, keyVersionId };
	},

	async decrypt(
		orgId: string,
		appId: string,
		ciphertext: string,
		aad: string,
		_keyVersionId: string,
	): Promise<{ plaintext: string }> {
		return decryptAes(orgId, appId, ciphertext, aad, _keyVersionId);
	},

	async encryptWithSession(
		orgId: string,
		appId: string,
		plaintext: string,
		aad: string,
		sessionToken: string,
	): Promise<{ ciphertext: string; keyVersionId: string }> {
		if (!sessionToken) {
			throw new AppError(
				"miniKMS session is not available.",
				503,
				"MINIKMS_SESSION_UNAVAILABLE",
			);
		}
		return this.encrypt(orgId, appId, plaintext, aad);
	},

	async decryptWithSession(
		orgId: string,
		appId: string,
		ciphertext: string,
		aad: string,
		keyVersionId: string,
		sessionToken: string,
	): Promise<{ plaintext: string }> {
		if (!sessionToken) {
			throw new AppError(
				"miniKMS session is not available.",
				503,
				"MINIKMS_SESSION_UNAVAILABLE",
			);
		}
		return decryptAes(orgId, appId, ciphertext, aad, keyVersionId);
	},

	async batchEncrypt(
		orgId: string,
		appId: string,
		items: { plaintext: string; aad: string }[],
	): Promise<{ ciphertext: string; keyVersionId: string }[]> {
		await beforeTenantOp(orgId, appId);
		return Promise.all(
			items.map((item) => this.encrypt(orgId, appId, item.plaintext, item.aad)),
		);
	},

	async batchDecrypt(
		orgId: string,
		appId: string,
		items: { ciphertext: string; aad: string; keyVersionId: string }[],
	): Promise<{ plaintext: string }[]> {
		await beforeTenantOp(orgId, appId);
		return Promise.all(
			items.map((item) =>
				this.decrypt(orgId, appId, item.ciphertext, item.aad, item.keyVersionId),
			),
		);
	},

	async healthCheck(): Promise<boolean> {
		return true;
	},

	// ─── PKI mock methods ────────────────────────────────────────────

	async createOrgCA(
		orgId: string,
		orgName: string,
	): Promise<{ certPem: string; serialHex: string }> {
		await beforeTenantOp(orgId, "");
		if (orgCAs.has(orgId)) {
			throw new Error("Org CA already exists for this org");
		}
		const serialHex = nextSerial();
		const certPem = mockCertPem(`${orgName} CA`);
		orgCAs.set(orgId, { certPem, serialHex });
		pkiCerts.set(serialHex, {
			serialHex,
			orgId,
			certType: "org_ca",
			revoked: false,
			revokedAt: "",
		});
		return { certPem, serialHex };
	},

	async issueMemberCert(
		memberId: string,
		memberEmail: string,
		orgId: string,
		_role: string,
		csrPem?: string,
	): Promise<{ certPem: string; keyPem: string; serialHex: string }> {
		await beforeTenantOp(orgId, "");
		if (!orgCAs.has(orgId)) {
			throw new Error("Org CA not initialized");
		}
		const serialHex = nextSerial();
		const certPem = mockCertPem(memberEmail);
		const keyPem = csrPem?.trim() ? "" : mockKeyPem();
		pkiCerts.set(serialHex, {
			serialHex,
			orgId,
			certType: "member",
			revoked: false,
			revokedAt: "",
		});
		return { certPem, keyPem, serialHex };
	},

	async issueLeafCert(input: {
		orgId: string;
		commonName: string;
		dnsSans: string[];
		ttlDays: number;
		keyAlgorithm: string;
	}): Promise<{ certPem: string; keyPem: string; serialHex: string }> {
		await beforeTenantOp(input.orgId, "");
		if (!orgCAs.has(input.orgId)) {
			throw new Error("Org CA not initialized");
		}
		const serialHex = nextSerial();
		const certPem = mockCertPem(input.commonName);
		const keyPem = mockKeyPem();
		pkiCerts.set(serialHex, {
			serialHex,
			orgId: input.orgId,
			certType: "leaf",
			revoked: false,
			revokedAt: "",
		});
		return { certPem, keyPem, serialHex };
	},

	async signCsr(input: {
		orgId: string;
		csrPem: string;
		ttlDays: number;
	}): Promise<{ certPem: string; serialHex: string }> {
		await beforeTenantOp(input.orgId, "");
		if (!orgCAs.has(input.orgId)) {
			throw new Error("Org CA not initialized");
		}
		const serialHex = nextSerial();
		const cn = input.csrPem.includes("CN=") ? "csr.example.test" : "csr.example.test";
		const certPem = mockCertPem(cn);
		pkiCerts.set(serialHex, {
			serialHex,
			orgId: input.orgId,
			certType: "leaf",
			revoked: false,
			revokedAt: "",
		});
		return { certPem, serialHex };
	},

	async revokeCert(
		serialHex: string,
		orgId: string,
		_reason: number,
	): Promise<{ success: boolean }> {
		await beforeTenantOp(orgId, "");
		const cert = pkiCerts.get(serialHex);
		if (!cert || cert.orgId !== orgId) {
			throw new Error("Certificate not found");
		}
		cert.revoked = true;
		cert.revokedAt = new Date().toISOString();
		return { success: true };
	},

	async getCRL(
		orgId: string,
		deltaOnly: boolean,
	): Promise<{ crlDer: Buffer; crlNumber: number; isDelta: boolean }> {
		await beforeTenantOp(orgId, "");
		// Return a fake DER buffer that, when base64-encoded, is a recognisable placeholder
		const fakeDer = Buffer.from("MOCK-CRL-DER-DATA");
		return { crlDer: fakeDer, crlNumber: 1, isDelta: deltaOnly };
	},

	async checkOCSP(
		serialHex: string,
		orgId: string,
	): Promise<{ status: number; revokedAt: string }> {
		await beforeTenantOp(orgId, "");
		const cert = pkiCerts.get(serialHex);
		if (!cert || cert.orgId !== orgId) {
			return { status: 2, revokedAt: "" }; // unknown
		}
		if (cert.revoked) {
			return { status: 1, revokedAt: cert.revokedAt }; // revoked
		}
		return { status: 0, revokedAt: "" }; // good
	},

	async getRootCA(): Promise<{ certPem: string }> {
		return { certPem: MOCK_ROOT_CA_PEM };
	},

	// ─── Vault service mock methods ─────────────────────────────────

	async getKeyInfo(orgId: string, scopeId: string): Promise<KeyInfoResult> {
		await beforeTenantOp(orgId, scopeId);
		return {
			keyVersionId: "mock-kv",
			version: 1,
			encryptionCount: 0,
			maxEncryptions: 0,
			status: "active",
		};
	},

	async createDataKey(orgId: string, scopeId: string): Promise<CreateDataKeyResult> {
		await beforeTenantOp(orgId, scopeId);
		return { keyVersionId: `mock-v1-${randomUUID().slice(0, 8)}`, version: 1 };
	},

	async rotateDataKey(orgId: string, scopeId: string): Promise<RotateDataKeyResult> {
		await beforeTenantOp(orgId, scopeId);
		return { newKeyVersionId: `mock-v2-${randomUUID().slice(0, 8)}` };
	},

	async reEncrypt(
		orgId: string,
		scopeId: string,
		ciphertext: string,
		_sourceAad: string,
		_targetAad: string,
		_sourceKeyVersionId: string,
	): Promise<ReEncryptResult> {
		await beforeTenantOp(orgId, scopeId);
		return { ciphertext, keyVersionId: "mock-kv" };
	},

	async setTenantWrappingKey(input: {
		tenantId: string;
		kek: Buffer;
		kekVersion: number;
		allowRootUnwrap?: boolean;
	}): Promise<void> {
		if (!mockSupportsTenantRewrap) {
			throw new AppError(
				"miniKMS sidecar does not support tenant wrapping RPCs.",
				503,
				"CMK_SIDECAR_RPC_UNAVAILABLE",
			);
		}
		if (mockSetWrappingImpl) {
			await mockSetWrappingImpl(input);
		}
		tenantWrapState.set(input.tenantId, {
			kek: Buffer.from(input.kek),
			allowRootUnwrap: Boolean(input.allowRootUnwrap),
		});
	},

	async clearTenantWrappingKey(tenantId: string): Promise<void> {
		if (!mockSupportsTenantRewrap) {
			throw new AppError(
				"miniKMS sidecar does not support tenant wrapping RPCs.",
				503,
				"CMK_SIDECAR_RPC_UNAVAILABLE",
			);
		}
		if (mockClearImpl) {
			await mockClearImpl(tenantId);
		}
		tenantWrapState.delete(tenantId);
	},

	async rewrapTenantDataKeys(input: {
		tenantId: string;
		target: RewrapTarget;
		allowRootUnwrap?: boolean;
	}): Promise<void> {
		if (!mockSupportsTenantRewrap) {
			throw new AppError(
				"miniKMS sidecar does not support tenant wrapping RPCs.",
				503,
				"CMK_SIDECAR_RPC_UNAVAILABLE",
			);
		}
		if (mockRewrapImpl) {
			await mockRewrapImpl(input);
			return;
		}
		throw new AppError(
			"Sidecar has no persisted tenant wrapping key for this organization.",
			503,
			"CMK_BREAK_GLASS_KEK_MISSING",
		);
	},

	async vaultWrite(req: VaultWriteRequest, _sessionToken: string): Promise<VaultWriteResult> {
		await beforeTenantOp(req.orgId, req.scopeId);
		assertMinikmsEntryType(req.entryType);
		const k = vaultKey(req.orgId, req.scopeId, req.entryType, req.key, req.envTypeId);
		const existing = vaultStore.get(k);
		const version = (existing?.version || 0) + 1;
		vaultStore.set(k, { value: req.value, version, createdBy: req.createdBy, createdAt: Date.now() });
		return { id: `mock-${k}-v${version}`, version, keyVersionId: `mock-kv-${randomUUID().slice(0, 8)}` };
	},

	async vaultRead(req: VaultReadRequest, _sessionToken: string): Promise<VaultReadResult> {
		await beforeTenantOp(req.orgId, req.scopeId);
		const k = vaultKey(req.orgId, req.scopeId, req.entryType, req.key, req.envTypeId);
		const entry = vaultStore.get(k);
		if (!entry) {
			const err = new Error("NOT_FOUND") as any;
			err.code = 5; // gRPC NOT_FOUND
			throw err;
		}
		return {
			id: `mock-${k}`, orgId: req.orgId, scopeId: req.scopeId, entryType: req.entryType,
			key: req.key, envTypeId: req.envTypeId, encryptedValue: entry.value,
			keyVersionId: "mock-kv", version: entry.version,
			createdAt: String(Math.floor(entry.createdAt / 1000)), createdBy: entry.createdBy,
		};
	},

	async vaultBatchRead(
		req: VaultBatchReadRequest,
		sessionToken: string,
	): Promise<VaultBatchReadItemResult[]> {
		await beforeTenantOp(req.orgId, req.scopeId);
		// Honour the sidecar's 200-key hard cap in tests so chunking logic in
		// callers is exercised without needing a real gRPC stub.
		if (req.keys.length > 200) {
			const err = new Error("BatchRead keys exceeds 200") as any;
			err.code = 3; // gRPC INVALID_ARGUMENT
			throw err;
		}
		// Delegate to `this.vaultRead` so tests that patch `vaultRead`
		// (e.g. to poison ciphertext or to inject per-key failures) see the
		// same codepath exercised by the batch hot path in production.
		const results: VaultBatchReadItemResult[] = [];
		for (const key of req.keys) {
			try {
				const result = await this.vaultRead(
					{
						orgId: req.orgId,
						scopeId: req.scopeId,
						entryType: req.entryType,
						key,
						envTypeId: req.envTypeId,
						clientSideDecrypt: req.clientSideDecrypt,
					},
					sessionToken,
				);
				results.push({ key, result });
			} catch (err) {
				if (err instanceof Error && "code" in err && (err as { code?: number }).code === 5) {
					results.push({ key, errorCode: "not_found", errorMessage: "" });
					continue;
				}
				throw err;
			}
		}
		return results;
	},

	async vaultDelete(
		orgId: string,
		scopeId: string,
		entryType: string,
		key: string,
		envTypeId: string | undefined,
		_sessionToken: string,
	): Promise<boolean> {
		await beforeTenantOp(orgId, scopeId);
		const k = vaultKey(orgId, scopeId, entryType, key, envTypeId);
		return vaultStore.delete(k);
	},

	async vaultDestroy(
		orgId: string,
		scopeId: string,
		entryType: string,
		key: string,
		envTypeId: string | undefined,
		_version: number,
		_sessionToken: string,
	): Promise<number> {
		await beforeTenantOp(orgId, scopeId);
		const k = vaultKey(orgId, scopeId, entryType, key, envTypeId);
		return vaultStore.delete(k) ? 1 : 0;
	},

	async vaultList(
		orgId: string,
		scopeId: string,
		entryType: string,
		envTypeId: string | undefined,
		_sessionToken: string,
	): Promise<VaultListEntry[]> {
		await beforeTenantOp(orgId, scopeId);
		const prefix = `${orgId}:${scopeId}:${entryType}:${envTypeId || ""}:`;
		const entries: VaultListEntry[] = [];
		for (const [k, v] of vaultStore) {
			if (k.startsWith(prefix)) {
				const key = k.slice(prefix.length);
				entries.push({ key, latestVersion: v.version, createdAt: String(v.createdAt), updatedAt: String(v.createdAt) });
			}
		}
		return entries;
	},

	async vaultHistory(
		orgId: string,
		scopeId: string,
		_entryType: string,
		_key: string,
		_envTypeId: string | undefined,
		_sessionToken: string,
	): Promise<VaultVersionEntry[]> {
		await beforeTenantOp(orgId, scopeId);
		return [];
	},

	// ─── Session service mock methods ───────────────────────────────

	async issueSessionChallenge(certSerial: string): Promise<SessionChallenge> {
		return { nonce: randomBytes(32), expiresAt: String(Math.floor(Date.now() / 1000) + 60) };
	},

	async createSessionByCert(req: CreateSessionByCertRequest): Promise<CreateSessionResult> {
		return {
			sessionToken: `mock-session-cert-${req.certPem.length}`,
			expiresAt: String(Math.floor(Date.now() / 1000) + 3600),
			scopes: req.scopes ?? [],
		};
	},

	async createSessionManaged(req: CreateSessionManagedRequest): Promise<CreateSessionResult> {
		await beforeTenantOp(req.orgId, "");
		return {
			sessionToken: `mock-session-${req.memberId}-${req.orgId}`,
			expiresAt: String(Math.floor(Date.now() / 1000) + 3600),
			scopes: [],
		};
	},

	async issueMachineSession(req: IssueMachineSessionRequest): Promise<CreateSessionResult> {
		if (!req.appId) {
			throw new AppError("app_id is required", 400, "INVALID_ARGUMENT");
		}
		await beforeTenantOp(req.orgId, req.appId);
		const exp = Math.floor(Date.now() / 1000) + 3600;
		const scopes = req.scopes && req.scopes.length > 0 ? [...req.scopes] : ["vault:read"];
		return {
			sessionToken: mintMockSessionJwt({
				kind: "machine",
				org: req.orgId,
				app: req.appId,
				env: req.envId ?? "",
				sub: `workload:${req.orgId}:${req.appId}`,
				scopes,
				exp,
			}),
			expiresAt: String(exp),
			scopes,
		};
	},

	async validateSession(_token: string): Promise<ValidateSessionResult> {
		return { valid: true, memberId: "mock", orgId: "mock", role: "admin", certSerial: "mock", scopes: [], expiresAt: "" };
	},

	async revokeSession(_token: string): Promise<boolean> {
		return true;
	},

	async revokeMemberSessions(_memberId: string, orgId: string): Promise<number> {
		await beforeTenantOp(orgId, "");
		return 0;
	},
};
