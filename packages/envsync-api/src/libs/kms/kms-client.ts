import path from "node:path";
import { SpanKind, type Span } from "@opentelemetry/api";
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";

import { AppError } from "@/libs/errors";
import { loadMinikmsGrpcCredentials as buildMinikmsGrpcCredentials } from "@/libs/kms/grpc-credentials";
import {
	bootstrapSessionFromMetadata,
	asMinikmsSessionError,
	orgBootstrapSession,
	peekOrgBootstrapSession,
	rememberOrgBootstrapSession,
	requireUsableOrgSession,
	saveOrgBootstrapSession,
} from "@/libs/kms/org-session";
import { resolveKmsProtoDir } from "@/libs/kms/proto-path";
import { dispatchMinikmsUnary } from "@/libs/kms/request-proof";
import { config } from "@/utils/env";
import infoLogs, { LogTypes } from "@/libs/logger";
import { withSpan } from "@/libs/telemetry";
import { externalServiceCalls } from "@/libs/telemetry/metrics";

/** Scope used to encrypt CMK credentials. Must never be wrapped by the org CMK. */
export const KMS_CONFIG_SCOPE_ID = "__kms_config__";

export type TenantWrappingProvider = (input: {
	orgId: string;
	scopeId: string;
}) => Promise<void>;

export type RewrapTarget = "TENANT_KEK" | "ROOT";

export interface KeyInfoResult {
	keyVersionId: string;
	version: number;
	encryptionCount: number;
	maxEncryptions: number;
	status: string;
}

export interface CreateDataKeyResult {
	keyVersionId: string;
	version: number;
}

export interface RotateDataKeyResult {
	newKeyVersionId: string;
}

export interface ReEncryptResult {
	ciphertext: string;
	keyVersionId: string;
}

/**
 * KMS Client wrapping miniKMS gRPC Encrypt/Decrypt/BatchEncrypt/BatchDecrypt RPCs.
 * Singleton pattern matching VaultClient.
 *
 * Maps EnvSync concepts to generic miniKMS concepts:
 *   orgId  -> tenant_id
 *   appId  -> scope_id
 */

export interface EncryptResult {
	ciphertext: string; // base64-encoded
	keyVersionId: string;
}

export interface DecryptResult {
	plaintext: string;
}

export interface BatchEncryptItem {
	plaintext: string;
	aad: string;
}

export interface BatchDecryptItem {
	ciphertext: string;
	aad: string;
	keyVersionId: string;
}

// PKI result interfaces
export interface CreateOrgCAResult {
	certPem: string;
	serialHex: string;
}

export interface IssueMemberCertResult {
	certPem: string;
	keyPem: string;
	serialHex: string;
}

export interface IssueLeafCertResult {
	certPem: string;
	keyPem: string;
	serialHex: string;
}

export interface SignCSRResult {
	certPem: string;
	serialHex: string;
}

export interface RevokeCertResult {
	success: boolean;
}

export interface GetCRLResult {
	crlDer: Buffer;
	crlNumber: number;
	isDelta: boolean;
}

export interface CheckOCSPResult {
	status: number; // 0=good, 1=revoked, 2=unknown
	revokedAt: string; // RFC3339, empty if not revoked
}

export interface GetRootCAResult {
	certPem: string;
}

// Vault service interfaces
export interface VaultWriteRequest {
	orgId: string;
	scopeId: string;
	entryType: string;
	key: string;
	envTypeId?: string;
	value: Buffer;
	createdBy: string;
}

export interface VaultWriteResult {
	id: string;
	version: number;
	keyVersionId: string;
}

export interface VaultReadRequest {
	orgId: string;
	scopeId: string;
	entryType: string;
	key: string;
	envTypeId?: string;
	clientSideDecrypt?: boolean;
}

export interface VaultReadResult {
	id: string;
	orgId: string;
	scopeId: string;
	entryType: string;
	key: string;
	envTypeId?: string;
	encryptedValue: Buffer;
	keyVersionId: string;
	version: number;
	createdAt: string;
	createdBy: string;
	// For BYOK client-side decrypt
	memberWrapEphemeralPub?: Buffer;
	memberWrappedOrgcaKey?: Buffer;
}

export interface VaultListEntry {
	key: string;
	latestVersion: number;
	createdAt: string;
	updatedAt: string;
}

export interface VaultBatchReadRequest {
	orgId: string;
	scopeId: string;
	entryType: string;
	envTypeId?: string;
	keys: string[];
	clientSideDecrypt?: boolean;
}

/**
 * One result row for `vaultBatchRead`, order-aligned with the request's `keys`.
 *
 * Success: `result` is set and `errorCode` is empty.
 * Per-key failure: `errorCode` is a stable domain code from miniKMS
 *   (`not_found`, `failed_precondition`, `invalid_argument`, `internal`,
 *   `permission_denied`, `unauthenticated`, `resource_exhausted`) and the
 *   RPC itself still succeeded for the other keys. `errorMessage` is safe to
 *   surface to the caller and never contains another tenant's data.
 */
export interface VaultBatchReadItemResult {
	key: string;
	result?: VaultReadResult;
	errorCode?: string;
	errorMessage?: string;
}

/**
 * miniKMS Vault.BatchRead request cap (see minikms vault.proto). Chunk any
 * larger request into sequential RPCs so we stay within server limits.
 */
export const VAULT_BATCH_READ_MAX_KEYS = 200;

/**
 * Bounded concurrency for the per-key fallback path. Matches the historic
 * pLimit(10) in VaultEntryService.list so fallback latency is no worse than
 * the pre-BatchRead shape, while keeping the shared HTTP/2 channel sane.
 */
export const VAULT_BATCH_READ_FALLBACK_CONCURRENCY = 10;

export interface VaultVersionEntry {
	version: number;
	keyVersionId: string;
	createdAt: string;
	createdBy: string;
	deleted: boolean;
	destroyed: boolean;
}

// Session service interfaces
export interface CreateSessionManagedRequest {
	memberId: string;
	orgId: string;
	certSerial: string;
	scopes?: string[];
}

export interface CreateSessionByCertRequest {
	certPem: string;
	signedNonce: Buffer;
	nonce: Buffer;
	scopes?: string[];
}

export interface IssueMachineSessionRequest {
	orgId: string;
	appId: string;
	envId?: string;
	scopes?: string[];
}

export interface SessionChallenge {
	nonce: Buffer;
	expiresAt: string;
}

export interface CreateSessionResult {
	sessionToken: string;
	expiresAt: string;
	scopes: string[];
}

export interface ValidateSessionResult {
	valid: boolean;
	memberId: string;
	orgId: string;
	role: string;
	certSerial: string;
	scopes: string[];
	expiresAt: string;
}

function loadMinikmsGrpcCredentials(): grpc.ChannelCredentials {
	return buildMinikmsGrpcCredentials(config);
}

function protoPath(fileName: string): string {
	return path.join(resolveKmsProtoDir(import.meta.dir), fileName);
}

const PROTO_LOADER_OPTIONS: protoLoader.Options = {
	keepCase: true,
	longs: String,
	enums: String,
	defaults: true,
	oneofs: true,
};

/**
 * One HTTP/2 connection per client. Keepalive stays at or above the default
 * Go gRPC server MinTime (5 minutes) and does not ping idle channels, so a
 * stock miniKMS does not answer with ENHANCE_YOUR_CALM.
 */
const MINIKMS_CHANNEL_OPTIONS: grpc.ChannelOptions = {
	"grpc.keepalive_time_ms": 300_000,
	"grpc.keepalive_timeout_ms": 20_000,
	"grpc.keepalive_permit_without_calls": 0,
	"grpc.http2.min_time_between_pings_ms": 300_000,
};

/** Type for service constructor extracted from a loaded proto definition */
type GrpcServiceCtor = new (
	addr: string,
	creds: grpc.ChannelCredentials,
	options?: grpc.ChannelOptions & { channelOverride?: grpc.Channel },
) => grpc.Client;

type LoadedMinikmsServices = {
	KMSService: GrpcServiceCtor;
	HealthService: GrpcServiceCtor;
	PKIService: GrpcServiceCtor;
	VaultService: GrpcServiceCtor;
	SessionService: GrpcServiceCtor;
};

let loadedMinikmsServices: LoadedMinikmsServices | undefined;
let minikmsProtoLoads = 0;

/** How many times proto-loader has parsed the miniKMS set in this process. */
export function minikmsProtoLoadCount(): number {
	return minikmsProtoLoads;
}

function loadMinikmsServices(): LoadedMinikmsServices {
	if (loadedMinikmsServices) return loadedMinikmsServices;
	minikmsProtoLoads += 1;
	const packageDefinition = protoLoader.loadSync(
		["kms.proto", "health.proto", "pki.proto", "vault.proto", "session.proto"].map(protoPath),
		PROTO_LOADER_OPTIONS,
	);
	const root = grpc.loadPackageDefinition(packageDefinition) as unknown as NestedProto;
	loadedMinikmsServices = {
		KMSService: root.minikms.v1.KMSService,
		HealthService: root.grpc.health.v1.Health,
		PKIService: root.minikms.v1.PKIService,
		VaultService: root.minikms.v1.VaultService,
		SessionService: root.minikms.v1.SessionService,
	};
	return loadedMinikmsServices;
}

/** Helper to navigate nested proto package definitions by string keys */
interface NestedProto { [key: string]: NestedProto & GrpcServiceCtor }

// gRPC response shapes (wire format from proto stubs)
interface GrpcEncryptResponse { ciphertext: string; key_version_id: string }
interface GrpcDecryptResponse { plaintext: Buffer | string }
interface GrpcBatchEncryptResponse { items: Array<{ ciphertext: string; key_version_id: string }> }
interface GrpcBatchDecryptResponse { items: Array<{ plaintext: Buffer | string }> }
interface GrpcHealthResponse { status: string }
interface GrpcCreateOrgCAResponse { cert_pem: string; serial_hex: string }
interface GrpcIssueMemberCertResponse { cert_pem: string; key_pem: string; serial_hex: string }
interface GrpcIssueLeafCertResponse { cert_pem: string; key_pem: string; serial_hex: string }
interface GrpcSignCSRResponse { cert_pem: string; serial_hex: string }
interface GrpcRevokeCertResponse { success: boolean }
interface GrpcGetCRLResponse { crl_der: Buffer | string; crl_number: string | number; is_delta: boolean }
interface GrpcCheckOCSPResponse { status: number; revoked_at: string }
interface GrpcGetRootCAResponse { cert_pem: string }
interface GrpcCreateDataKeyResponse { key_version_id: string; version: number }
interface GrpcRotateDataKeyResponse { new_key_version_id: string }
interface GrpcReEncryptResponse { ciphertext: string; key_version_id: string }
interface GrpcGetKeyInfoResponse {
	key_version_id: string;
	version: number;
	encryption_count: string | number;
	max_encryptions: string | number;
	status: string;
}

// Vault gRPC response shapes
interface GrpcVaultWriteResponse { id: string; version: number; key_version_id: string }
interface GrpcVaultReadResponse {
	id: string; org_id: string; scope_id: string; entry_type: string;
	key: string; env_type_id: string; encrypted_value: Buffer;
	key_version_id: string; version: number; created_at: { seconds: string };
	created_by: string;
	member_wrap_ephemeral_pub: Buffer; member_wrapped_orgca_key: Buffer;
}
interface GrpcVaultDeleteResponse { success: boolean }
interface GrpcVaultDestroyResponse { success: boolean; destroyed_count: number }
interface GrpcVaultListResponse { entries: Array<{ key: string; latest_version: number; created_at: { seconds: string }; updated_at: { seconds: string } }> }
interface GrpcVaultBatchReadResponse {
	items: Array<{
		key: string;
		entry?: GrpcVaultReadResponse;
		error_code: string;
		error_message: string;
	}>;
}
interface GrpcVaultHistoryResponse { versions: Array<{ version: number; key_version_id: string; created_at: { seconds: string }; created_by: string; deleted: boolean; destroyed: boolean }> }

// Session gRPC response shapes
interface GrpcCreateSessionResponse { session_token: string; expires_at: { seconds: string }; scopes: string[] }
interface GrpcValidateSessionResponse { valid: boolean; member_id: string; org_id: string; role: string; cert_serial: string; scopes: string[]; expires_at: { seconds: string } }
interface GrpcRevokeSessionResponse { success: boolean }
interface GrpcRevokeMemberSessionsResponse { revoked_count: number }

function isVaultEntryNotFound(error: unknown): error is grpc.ServiceError {
	return Boolean(
		error instanceof Error
			&& "code" in error
			&& (error as grpc.ServiceError).code === grpc.status.INTERNAL
			&& error.message.toLowerCase().includes("vault entry not found"),
	);
}

function isGrpcNotFound(error: unknown): boolean {
	return Boolean(
		error instanceof Error
			&& "code" in error
			&& (error as grpc.ServiceError).code === grpc.status.NOT_FOUND,
	);
}

/**
 * Map an unexpected per-key `Read` or whole-chunk `BatchRead` failure to one
 * of the seven error codes rc.23 would attach to a BatchRead item. Lets the
 * caller apply the same per-key fallback whether miniKMS or this client
 * synthesised the failure. Must not leak sidecar `error_message` here.
 */
function classifyBatchReadErrorCode(error: unknown): string {
	if (!(error instanceof Error) || !("code" in error)) {
		return "internal";
	}
	const code = (error as { code?: number }).code;
	switch (code) {
		case grpc.status.NOT_FOUND:
			return "not_found";
		case grpc.status.INVALID_ARGUMENT:
			return "invalid_argument";
		case grpc.status.FAILED_PRECONDITION:
			return "failed_precondition";
		case grpc.status.PERMISSION_DENIED:
			return "permission_denied";
		case grpc.status.UNAUTHENTICATED:
			return "unauthenticated";
		case grpc.status.RESOURCE_EXHAUSTED:
			return "resource_exhausted";
		default:
			return "internal";
	}
}

function isGrpcUnimplemented(error: unknown): boolean {
	return Boolean(
		error instanceof Error
			&& "code" in error
			&& (error as grpc.ServiceError).code === grpc.status.UNIMPLEMENTED,
	);
}

function isMissingTenantKek(error: unknown): boolean {
	if (!(error instanceof Error)) {
		return false;
	}
	const grpcErr = error as grpc.ServiceError;
	if (grpcErr.code === grpc.status.NOT_FOUND || grpcErr.code === grpc.status.FAILED_PRECONDITION) {
		return /wrapping key|tenant kek|no.*kek|kek.*missing/i.test(error.message);
	}
	return /wrapping key|tenant kek|no.*kek|kek.*missing/i.test(error.message);
}

function isGrpcDeadline(error: unknown): boolean {
	return Boolean(
		error instanceof Error
			&& "code" in error
			&& (error as grpc.ServiceError).code === grpc.status.DEADLINE_EXCEEDED,
	);
}

function mapTenantWrappingError(error: unknown): never {
	if (error instanceof AppError) {
		throw error;
	}
	if (isGrpcUnimplemented(error)) {
		throw new AppError(
			"miniKMS sidecar does not support tenant wrapping RPCs.",
			503,
			"CMK_SIDECAR_RPC_UNAVAILABLE",
		);
	}
	if (isGrpcDeadline(error)) {
		throw new AppError(
			"miniKMS tenant wrapping RPC timed out.",
			504,
			"KMS_JOB_TIMEOUT",
		);
	}
	if (isMissingTenantKek(error)) {
		throw new AppError(
			"Sidecar has no persisted tenant wrapping key for this organization.",
			503,
			"CMK_BREAK_GLASS_KEK_MISSING",
		);
	}
	throw error;
}

function normalizeVaultError(error: unknown): never {
	if (isVaultEntryNotFound(error)) {
		const normalized = new Error("vault entry not found") as grpc.ServiceError;
		normalized.code = grpc.status.NOT_FOUND;
		normalized.details = error.details;
		normalized.metadata = error.metadata;
		throw normalized;
	}
	throw error;
}

const GRPC_OPERATION_FIELDS = [
	"tenant_id",
	"org_id",
	"scope_id",
	"app_id",
	"entry_type",
	"key",
	"env_type_id",
	"member_id",
	"serial_number",
	"serial_hex",
	"cert_type",
	"version",
	"client_side_decrypt",
] as const;

function grpcOperationAttributes(request: Record<string, unknown>): Record<string, string | number | boolean> {
	const attributes: Record<string, string | number | boolean> = {};
	for (const field of GRPC_OPERATION_FIELDS) {
		const value = request[field];
		if (typeof value === "string" && value.length > 0 && value.length <= 200) {
			attributes[`minikms.${field}`] = value;
		} else if (typeof value === "number" || typeof value === "boolean") {
			attributes[`minikms.${field}`] = value;
		}
	}
	return attributes;
}

function describeGrpcOperation(serviceName: string, method: string, request: Record<string, unknown>): string {
	const parts = [`${serviceName}/${method}`];
	for (const field of ["org_id", "tenant_id", "scope_id", "app_id", "entry_type", "env_type_id", "key"] as const) {
		const value = request[field];
		if (typeof value === "string" && value.length > 0) {
			parts.push(`${field}=${value}`);
		}
	}
	return parts.join(" ");
}

function recordGrpcFailure(span: Span, serviceName: string, method: string, request: Record<string, unknown>, error: unknown) {
	const operation = describeGrpcOperation(serviceName, method, request);
	span.setAttribute("minikms.operation", operation);
	if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "number") {
		span.setAttribute("rpc.grpc.status_code", error.code);
	}
	const message = error instanceof Error ? error.message : String(error);
	span.addEvent("minikms.grpc.error", {
		"minikms.operation": operation,
		"exception.message": message.slice(0, 500),
	});
	infoLogs(`gRPC ${operation} failed: ${message}`, LogTypes.ERROR, "KMSClient");
}

export class KMSClient {
	private static instance: Promise<KMSClient> | undefined;
	static #provider: TenantWrappingProvider | null = null;
	private grpcAddr: string;
	private channel: grpc.Channel;
	private kmsStub: grpc.Client;
	private healthStub: grpc.Client;
	private pkiStub: grpc.Client;
	private vaultStub: grpc.Client;
	private sessionStub: grpc.Client;
	/** Remember the first UNIMPLEMENTED so later batch reads skip the probe. */
	private vaultBatchReadUnimplemented = false;

	private constructor() {
		this.grpcAddr = config.MINIKMS_GRPC_ADDR;
		const credentials = loadMinikmsGrpcCredentials();
		// Five service stubs share this channel, so the process pays for one TLS handshake.
		this.channel = new grpc.Channel(this.grpcAddr, credentials, MINIKMS_CHANNEL_OPTIONS);
		const services = loadMinikmsServices();
		const clientOptions = { ...MINIKMS_CHANNEL_OPTIONS, channelOverride: this.channel };
		this.kmsStub = new services.KMSService(this.grpcAddr, credentials, clientOptions);
		this.healthStub = new services.HealthService(this.grpcAddr, credentials, clientOptions);
		this.pkiStub = new services.PKIService(this.grpcAddr, credentials, clientOptions);
		this.vaultStub = new services.VaultService(this.grpcAddr, credentials, clientOptions);
		this.sessionStub = new services.SessionService(this.grpcAddr, credentials, clientOptions);
	}

	public static setTenantWrappingProvider(fn: TenantWrappingProvider | null) {
		this.#provider = fn;
	}

	/**
	 * Skip the org CMK when encrypting CMK credentials (`__kms_config__`).
	 * OSS / unregistered provider is a no-op.
	 */
	public static async beforeTenantOp(orgId: string, scopeId: string): Promise<void> {
		if (scopeId === KMS_CONFIG_SCOPE_ID) {
			return;
		}
		if (!KMSClient.#provider) {
			return;
		}
		await KMSClient.#provider({ orgId, scopeId });
	}

	public static getInstance(): Promise<KMSClient> {
		this.instance ??= this._getInstance().catch(err => {
			this.instance = undefined;
			throw err;
		});
		return this.instance;
	}

	/** Detached client for tests that replace the gRPC transport. */
	public static forTests(): KMSClient {
		return new KMSClient();
	}

	/** The single HTTP/2 channel used by every stub on this client. */
	public sharedGrpcChannel(): grpc.Channel {
		return this.channel;
	}

	public stubChannelsForTests(): grpc.Channel[] {
		return [this.kmsStub, this.healthStub, this.pkiStub, this.vaultStub, this.sessionStub].map(
			stub => stub.getChannel() as unknown as grpc.Channel,
		);
	}

	public closeForTests(): void {
		this.channel.close();
		this.kmsStub.close();
		this.healthStub.close();
		this.pkiStub.close();
		this.vaultStub.close();
		this.sessionStub.close();
	}

	private hasKmsMethod(name: string): boolean {
		return typeof (this.kmsStub as unknown as Record<string, unknown>)[name] === "function";
	}

	public supportsTenantRewrap(): boolean {
		return this.hasKmsMethod("SetTenantWrappingKey")
			&& this.hasKmsMethod("ClearTenantWrappingKey")
			&& this.hasKmsMethod("RewrapTenantDataKeys");
	}

	private static async _getInstance(): Promise<KMSClient> {
		const client = new KMSClient();
		infoLogs(
			`KMS client initialized, connecting to ${client.grpcAddr}`,
			LogTypes.LOGS,
			"KMSClient",
		);
		return client;
	}

	/**
	 * Promisify a unary gRPC call on the given stub, wrapped in an OTEL span.
	 */
	private rpcCall<TRes>(
		stub: grpc.Client,
		method: string,
		request: Record<string, unknown>,
		timeoutMs = 10_000,
		onMetadata?: (metadata: grpc.Metadata) => void,
	): Promise<TRes> {
		const serviceNameMap = new Map<grpc.Client, string>([
			[this.kmsStub, "minikms.v1.KMSService"],
			[this.pkiStub, "minikms.v1.PKIService"],
			[this.vaultStub, "minikms.v1.VaultService"],
			[this.sessionStub, "minikms.v1.SessionService"],
			[this.healthStub, "grpc.health.v1.Health"],
		]);
		const serviceName = serviceNameMap.get(stub) ?? "unknown";
		const [host, portMaybe] = this.grpcAddr.split(":");
		const port = Number(portMaybe || "50051");
		const operation = grpcOperationAttributes(request);
		return withSpan(
			`grpc ${serviceName}/${method}`,
			{
				"rpc.system": "grpc",
				"rpc.service": serviceName,
				"rpc.method": method,
				"peer.service": "minikms",
				"server.address": host,
				"server.port": port,
				"network.peer.address": host,
				"minikms.operation": describeGrpcOperation(serviceName, method, request),
				...operation,
			},
			async (span) => {
				externalServiceCalls.add(1, { "peer.service": "minikms", "rpc.method": method });
				span.addEvent("minikms.grpc.request", operation);
				try {
					return await dispatchMinikmsUnary<TRes>(stub, method, request, timeoutMs, undefined, onMetadata);
				} catch (error) {
					recordGrpcFailure(span, serviceName, method, request, error);
					throw asMinikmsSessionError(error);
				}
			},
			SpanKind.CLIENT,
		);
	}

	/**
	 * Encrypt a single value via miniKMS.
	 * Maps orgId -> tenant_id, appId -> scope_id for the generic KMS interface.
	 */
	public async encrypt(
		orgId: string,
		appId: string,
		plaintext: string,
		aad: string,
	): Promise<EncryptResult> {
		await KMSClient.beforeTenantOp(orgId, appId);
		try {
			const response = await this.callForOrg<GrpcEncryptResponse>(this.kmsStub, "Encrypt", {
				tenant_id: orgId,
				scope_id: appId,
				plaintext: Buffer.from(plaintext, "utf-8"),
				aad,
			}, orgId);

			return {
				ciphertext: response.ciphertext,
				keyVersionId: response.key_version_id,
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(
					`KMS Encrypt error: ${error.message}`,
					LogTypes.ERROR,
					"KMSClient",
				);
			}
			throw error;
		}
	}

	/**
	 * Decrypt a single value via miniKMS.
	 */
	public async decrypt(
		orgId: string,
		appId: string,
		ciphertext: string,
		aad: string,
		keyVersionId: string,
	): Promise<DecryptResult> {
		await KMSClient.beforeTenantOp(orgId, appId);
		try {
			const response = await this.callForOrg<GrpcDecryptResponse>(this.kmsStub, "Decrypt", {
				tenant_id: orgId,
				scope_id: appId,
				ciphertext,
				aad,
				key_version_id: keyVersionId,
			}, orgId);

			return {
				plaintext: Buffer.from(response.plaintext).toString("utf-8"),
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(
					`KMS Decrypt error: ${error.message}`,
					LogTypes.ERROR,
					"KMSClient",
				);
			}
			throw error;
		}
	}

	/**
	 * Encrypt with an explicit session token (KindMachine workload).
	 * `encrypt()` uses the org bootstrap session, which still needs user DPoP
	 * under MINIKMS_DPOP_MODE=enforce.
	 */
	public async encryptWithSession(
		orgId: string,
		appId: string,
		plaintext: string,
		aad: string,
		sessionToken: string,
	): Promise<EncryptResult> {
		await KMSClient.beforeTenantOp(orgId, appId);
		try {
			const response = await this.rpcCallWithAuth<GrpcEncryptResponse>(this.kmsStub, "Encrypt", {
				tenant_id: orgId,
				scope_id: appId,
				plaintext: Buffer.from(plaintext, "utf-8"),
				aad,
			}, sessionToken, 10_000, true); // KindMachine: do not copy inbound user DPoP or access token.

			return {
				ciphertext: response.ciphertext,
				keyVersionId: response.key_version_id,
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(
					`KMS Encrypt error: ${error.message}`,
					LogTypes.ERROR,
					"KMSClient",
				);
			}
			throw error;
		}
	}

	/**
	 * Decrypt with an explicit session token (KindMachine workload).
	 * `decrypt()` uses the org bootstrap session, which still needs user DPoP
	 * under MINIKMS_DPOP_MODE=enforce.
	 */
	public async decryptWithSession(
		orgId: string,
		appId: string,
		ciphertext: string,
		aad: string,
		keyVersionId: string,
		sessionToken: string,
	): Promise<DecryptResult> {
		await KMSClient.beforeTenantOp(orgId, appId);
		try {
			const response = await this.rpcCallWithAuth<GrpcDecryptResponse>(this.kmsStub, "Decrypt", {
				tenant_id: orgId,
				scope_id: appId,
				ciphertext,
				aad,
				key_version_id: keyVersionId,
			}, sessionToken, 10_000, true); // KindMachine: do not copy inbound user DPoP or access token.

			return {
				plaintext: Buffer.from(response.plaintext).toString("utf-8"),
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(
					`KMS Decrypt error: ${error.message}`,
					LogTypes.ERROR,
					"KMSClient",
				);
			}
			throw error;
		}
	}

	/**
	 * Batch encrypt multiple values in a single call.
	 */
	public async batchEncrypt(
		orgId: string,
		appId: string,
		items: BatchEncryptItem[],
	): Promise<EncryptResult[]> {
		await KMSClient.beforeTenantOp(orgId, appId);
		try {
			const response = await this.callForOrg<GrpcBatchEncryptResponse>(this.kmsStub, "BatchEncrypt", {
				tenant_id: orgId,
				scope_id: appId,
				items: items.map((item) => ({
					plaintext: Buffer.from(item.plaintext, "utf-8"),
					aad: item.aad,
				})),
			}, orgId);

			return response.items.map((item) => ({
				ciphertext: item.ciphertext,
				keyVersionId: item.key_version_id,
			}));
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(
					`KMS BatchEncrypt error: ${error.message}`,
					LogTypes.ERROR,
					"KMSClient",
				);
			}
			throw error;
		}
	}

	/**
	 * Batch decrypt multiple values in a single call.
	 */
	public async batchDecrypt(
		orgId: string,
		appId: string,
		items: BatchDecryptItem[],
	): Promise<DecryptResult[]> {
		await KMSClient.beforeTenantOp(orgId, appId);
		try {
			const response = await this.callForOrg<GrpcBatchDecryptResponse>(this.kmsStub, "BatchDecrypt", {
				tenant_id: orgId,
				scope_id: appId,
				items: items.map((item) => ({
					ciphertext: item.ciphertext,
					aad: item.aad,
					key_version_id: item.keyVersionId,
				})),
			}, orgId);

			return response.items.map((item) => ({
				plaintext: Buffer.from(item.plaintext).toString("utf-8"),
			}));
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(
					`KMS BatchDecrypt error: ${error.message}`,
					LogTypes.ERROR,
					"KMSClient",
				);
			}
			throw error;
		}
	}

	/**
	 * Health check for the miniKMS service.
	 */
	public async healthCheck(): Promise<boolean> {
		try {
			const response = await this.rpcCall<GrpcHealthResponse>(this.healthStub, "Check", {
				service: "minikms",
			});
			return response.status === "SERVING";
		} catch {
			return false;
		}
	}

	// ─── PKI methods ──────────────────────────────────────────────────

	/**
	 * Create an Org Intermediate CA via miniKMS PKI.
	 */
	public async createOrgCA(orgId: string, orgName: string): Promise<CreateOrgCAResult> {
		await KMSClient.beforeTenantOp(orgId, "");
		try {
			let headers: grpc.Metadata | undefined;
			const response = await this.rpcCall<GrpcCreateOrgCAResponse>(this.pkiStub, "CreateOrgCA", {
				org_id: orgId,
				org_name: orgName,
			}, 10_000, metadata => {
				headers = metadata;
			});
			const bootstrap = bootstrapSessionFromMetadata(headers);
			if (bootstrap && rememberOrgBootstrapSession(orgId, bootstrap.token, bootstrap.memberSerial)) {
				try {
					await saveOrgBootstrapSession(orgId);
				} catch {
					infoLogs(
						`miniKMS org session kept in memory for org ${orgId}`,
						LogTypes.ERROR,
						"KMSClient",
					);
				}
			} else if (!peekOrgBootstrapSession(orgId)) {
				infoLogs(
					`PKI CreateOrgCA returned no bootstrap session for org ${orgId}`,
					LogTypes.ERROR,
					"KMSClient",
				);
			}
			return {
				certPem: response.cert_pem,
				serialHex: response.serial_hex,
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`PKI CreateOrgCA error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	/**
	 * Issue a member certificate via miniKMS PKI.
	 */
	public async issueMemberCert(
		memberId: string,
		memberEmail: string,
		orgId: string,
		role: string,
		csrPem?: string,
	): Promise<IssueMemberCertResult> {
		await KMSClient.beforeTenantOp(orgId, "");
		try {
			const response = await this.callForOrg<GrpcIssueMemberCertResponse>(this.pkiStub, "IssueMemberCert", {
				member_id: memberId,
				member_email: memberEmail,
				org_id: orgId,
				role,
				...(csrPem?.trim() ? { csr_pem: csrPem } : {}),
			}, orgId);
			return {
				certPem: response.cert_pem,
				keyPem: response.key_pem,
				serialHex: response.serial_hex,
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`PKI IssueMemberCert error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	public async createOrgCACSR(orgId: string, orgName: string): Promise<{ csrPem: string }> {
		await KMSClient.beforeTenantOp(orgId, "");
		const response = await this.callForOrg<{ csr_pem: string }>(this.pkiStub, "CreateOrgCACSR", {
			org_id: orgId,
			org_name: orgName,
		}, orgId);
		return { csrPem: response.csr_pem };
	}

	public async installOrgCA(orgId: string, certPem: string, chainPem: string): Promise<CreateOrgCAResult> {
		await KMSClient.beforeTenantOp(orgId, "");
		const response = await this.callForOrg<GrpcCreateOrgCAResponse>(this.pkiStub, "InstallOrgCA", {
			org_id: orgId,
			cert_pem: certPem,
			chain_pem: chainPem,
		}, orgId);
		return { certPem: response.cert_pem, serialHex: response.serial_hex };
	}

	public async createEnvCA(orgId: string, envId: string, name: string): Promise<CreateOrgCAResult> {
		await KMSClient.beforeTenantOp(orgId, "");
		const response = await this.callForOrg<GrpcCreateOrgCAResponse>(this.pkiStub, "CreateEnvCA", {
			org_id: orgId,
			env_id: envId,
			name,
		}, orgId);
		return {
			certPem: response.cert_pem,
			serialHex: response.serial_hex,
		};
	}

	public async issueLeafCert(input: {
		orgId: string;
		commonName: string;
		dnsSans: string[];
		ttlDays: number;
		keyAlgorithm: string;
		envId?: string;
	}): Promise<IssueLeafCertResult> {
		await KMSClient.beforeTenantOp(input.orgId, "");
		try {
			const response = await this.callForOrg<GrpcIssueLeafCertResponse>(this.pkiStub, "IssueLeafCert", {
				org_id: input.orgId,
				common_name: input.commonName,
				dns_sans: input.dnsSans,
				ttl_days: input.ttlDays,
				key_algorithm: input.keyAlgorithm,
				env_id: input.envId ?? "",
			}, input.orgId);
			return {
				certPem: response.cert_pem,
				keyPem: response.key_pem,
				serialHex: response.serial_hex,
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`PKI IssueLeafCert error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	public async signCsr(input: {
		orgId: string;
		csrPem: string;
		ttlDays: number;
		envId?: string;
	}): Promise<SignCSRResult> {
		await KMSClient.beforeTenantOp(input.orgId, "");
		try {
			const response = await this.callForOrg<GrpcSignCSRResponse>(this.pkiStub, "SignCSR", {
				org_id: input.orgId,
				csr_pem: input.csrPem,
				ttl_days: input.ttlDays,
				env_id: input.envId ?? "",
			}, input.orgId);
			return {
				certPem: response.cert_pem,
				serialHex: response.serial_hex,
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`PKI SignCSR error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	/**
	 * Revoke a certificate via miniKMS PKI.
	 */
	public async revokeCert(serialHex: string, orgId: string, reason: number): Promise<RevokeCertResult> {
		await KMSClient.beforeTenantOp(orgId, "");
		try {
			const response = await this.callForOrg<GrpcRevokeCertResponse>(this.pkiStub, "RevokeCert", {
				serial_hex: serialHex,
				org_id: orgId,
				reason,
			}, orgId);
			return { success: response.success };
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`PKI RevokeCert error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	/**
	 * Get the CRL for an org via miniKMS PKI.
	 */
	public async getCRL(orgId: string, deltaOnly: boolean): Promise<GetCRLResult> {
		await KMSClient.beforeTenantOp(orgId, "");
		try {
			const response = await this.callForOrg<GrpcGetCRLResponse>(this.pkiStub, "GetCRL", {
				org_id: orgId,
				delta_only: deltaOnly,
			}, orgId);
			return {
				crlDer: Buffer.from(response.crl_der),
				crlNumber: Number(response.crl_number),
				isDelta: response.is_delta,
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`PKI GetCRL error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	/**
	 * Check OCSP status for a certificate via miniKMS PKI.
	 */
	public async checkOCSP(serialHex: string, orgId: string): Promise<CheckOCSPResult> {
		await KMSClient.beforeTenantOp(orgId, "");
		try {
			const response = await this.callForOrg<GrpcCheckOCSPResponse>(this.pkiStub, "CheckOCSP", {
				serial_hex: serialHex,
				org_id: orgId,
			}, orgId);
			return {
				status: response.status,
				revokedAt: response.revoked_at || "",
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`PKI CheckOCSP error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	/**
	 * Get the root CA certificate via miniKMS PKI.
	 */
	public async getRootCA(orgId?: string): Promise<GetRootCAResult> {
		try {
			const response = await this.callForOrg<GrpcGetRootCAResponse>(this.pkiStub, "GetRootCA", {}, orgId ?? "");
			return { certPem: response.cert_pem };
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`PKI GetRootCA error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	// ─── Vault service methods ──────────────────────────────────────

	/**
	 * Write a value to the vault. The value should be pre-encrypted with Layer 1 (RSA/Hybrid).
	 * miniKMS applies Layer 2 (ECIES) and Layer 3 (KMS envelope) internally.
	 */
	public async vaultWrite(
		req: VaultWriteRequest,
		sessionToken: string,
	): Promise<VaultWriteResult> {
		await KMSClient.beforeTenantOp(req.orgId, req.scopeId);
		try {
			const response = await this.rpcCallWithAuth<GrpcVaultWriteResponse>(
				this.vaultStub,
				"Write",
				{
					org_id: req.orgId,
					scope_id: req.scopeId,
					entry_type: req.entryType,
					key: req.key,
					env_type_id: req.envTypeId || "",
					value: req.value,
					created_by: req.createdBy,
				},
				sessionToken,
			);
			return {
				id: response.id,
				version: response.version,
				keyVersionId: response.key_version_id,
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`Vault Write error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	/**
	 * Read the latest version of a vault entry.
	 */
	public async vaultRead(
		req: VaultReadRequest,
		sessionToken: string,
	): Promise<VaultReadResult> {
		await KMSClient.beforeTenantOp(req.orgId, req.scopeId);
		try {
			const response = await this.rpcCallWithAuth<GrpcVaultReadResponse>(
				this.vaultStub,
				"Read",
				{
					org_id: req.orgId,
					scope_id: req.scopeId,
					entry_type: req.entryType,
					key: req.key,
					env_type_id: req.envTypeId || "",
					client_side_decrypt: req.clientSideDecrypt ?? false,
				},
				sessionToken,
			);
			return this.mapVaultReadResponse(response);
		} catch (error) {
			if (isVaultEntryNotFound(error)) {
				normalizeVaultError(error);
			}
			if (error instanceof Error) {
				infoLogs(`Vault Read error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			normalizeVaultError(error);
		}
	}

	/**
	 * Read many vault entries in a single RPC. Result order matches `req.keys`.
	 *
	 * Chunks into batches of {@link VAULT_BATCH_READ_MAX_KEYS} per the miniKMS
	 * server-side limit. Per-key failures return an item with `errorCode` set;
	 * only transport/session errors reject the promise. When miniKMS answers
	 * `UNIMPLEMENTED` (older builds without the BatchRead RPC), falls back to
	 * concurrent per-key `Read` calls and remembers the capability for the
	 * lifetime of this client so later calls go straight to the fallback path.
	 */
	public async vaultBatchRead(
		req: VaultBatchReadRequest,
		sessionToken: string,
	): Promise<VaultBatchReadItemResult[]> {
		if (req.keys.length === 0) {
			return [];
		}
		await KMSClient.beforeTenantOp(req.orgId, req.scopeId);

		const chunks: string[][] = [];
		for (let i = 0; i < req.keys.length; i += VAULT_BATCH_READ_MAX_KEYS) {
			chunks.push(req.keys.slice(i, i + VAULT_BATCH_READ_MAX_KEYS));
		}

		// Fallback path (first-call probe hit UNIMPLEMENTED, or this client
		// already remembered that the sidecar lacks BatchRead).
		if (this.vaultBatchReadUnimplemented) {
			return this.vaultReadFallbackMany(req, sessionToken);
		}

		const aggregated: VaultBatchReadItemResult[] = [];
		for (const chunk of chunks) {
			try {
				const response = await this.rpcCallWithAuth<GrpcVaultBatchReadResponse>(
					this.vaultStub,
					"BatchRead",
					{
						org_id: req.orgId,
						scope_id: req.scopeId,
						entry_type: req.entryType,
						env_type_id: req.envTypeId || "",
						keys: chunk,
						client_side_decrypt: req.clientSideDecrypt ?? false,
					},
					sessionToken,
				);
				aggregated.push(...this.mapVaultBatchReadResponse(response, chunk));
			} catch (error) {
				// Any chunk failure — UNIMPLEMENTED, UNAVAILABLE, DEADLINE,
				// PERMISSION_DENIED, INTERNAL, or an AppError produced by
				// asMinikmsSessionError — must not discard the keys earlier
				// chunks already resolved. Fall back to per-key Read for the
				// unresolved tail; per-key errors surface as errorCode items.
				// Only UNIMPLEMENTED latches the capability flag so later
				// calls skip the probe; other errors (transient infra, bad
				// session) are not sidecar-capability signals.
				const resolved = aggregated.length;
				if (isGrpcUnimplemented(error)) {
					this.vaultBatchReadUnimplemented = true;
					infoLogs(
						"Vault BatchRead unsupported by miniKMS sidecar; falling back to per-key Read for the remaining keys.",
						LogTypes.LOGS,
						"KMSClient",
					);
				} else {
					if (error instanceof Error) {
						infoLogs(
							`Vault BatchRead chunk failed (${resolved}/${req.keys.length} keys already resolved); falling back to per-key Read: ${error.message}`,
							LogTypes.ERROR,
							"KMSClient",
						);
					}
				}
				const remaining: VaultBatchReadRequest = {
					...req,
					keys: req.keys.slice(resolved),
				};
				const fallback = await this.vaultReadFallbackMany(remaining, sessionToken);
				aggregated.push(...fallback);
				return aggregated;
			}
		}
		return aggregated;
	}

	/**
	 * Soft-delete a vault entry.
	 */
	public async vaultDelete(
		orgId: string,
		scopeId: string,
		entryType: string,
		key: string,
		envTypeId: string | undefined,
		sessionToken: string,
	): Promise<boolean> {
		await KMSClient.beforeTenantOp(orgId, scopeId);
		try {
			const response = await this.rpcCallWithAuth<GrpcVaultDeleteResponse>(
				this.vaultStub,
				"Delete",
				{ org_id: orgId, scope_id: scopeId, entry_type: entryType, key, env_type_id: envTypeId || "" },
				sessionToken,
			);
			return response.success;
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`Vault Delete error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			normalizeVaultError(error);
		}
	}

	/**
	 * Permanently destroy a vault entry.
	 */
	public async vaultDestroy(
		orgId: string,
		scopeId: string,
		entryType: string,
		key: string,
		envTypeId: string | undefined,
		version: number,
		sessionToken: string,
	): Promise<number> {
		await KMSClient.beforeTenantOp(orgId, scopeId);
		try {
			const response = await this.rpcCallWithAuth<GrpcVaultDestroyResponse>(
				this.vaultStub,
				"Destroy",
				{ org_id: orgId, scope_id: scopeId, entry_type: entryType, key, env_type_id: envTypeId || "", version },
				sessionToken,
			);
			return response.destroyed_count;
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`Vault Destroy error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			normalizeVaultError(error);
		}
	}

	/**
	 * List active keys in a vault scope.
	 */
	public async vaultList(
		orgId: string,
		scopeId: string,
		entryType: string,
		envTypeId: string | undefined,
		sessionToken: string,
	): Promise<VaultListEntry[]> {
		await KMSClient.beforeTenantOp(orgId, scopeId);
		try {
			const response = await this.rpcCallWithAuth<GrpcVaultListResponse>(
				this.vaultStub,
				"List",
				{ org_id: orgId, scope_id: scopeId, entry_type: entryType, env_type_id: envTypeId || "" },
				sessionToken,
			);
			return (response.entries || []).map((e) => ({
				key: e.key,
				latestVersion: e.latest_version,
				createdAt: e.created_at?.seconds || "",
				updatedAt: e.updated_at?.seconds || "",
			}));
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`Vault List error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	/**
	 * Get version history for a vault entry.
	 */
	public async vaultHistory(
		orgId: string,
		scopeId: string,
		entryType: string,
		key: string,
		envTypeId: string | undefined,
		sessionToken: string,
	): Promise<VaultVersionEntry[]> {
		await KMSClient.beforeTenantOp(orgId, scopeId);
		try {
			const response = await this.rpcCallWithAuth<GrpcVaultHistoryResponse>(
				this.vaultStub,
				"History",
				{ org_id: orgId, scope_id: scopeId, entry_type: entryType, key, env_type_id: envTypeId || "" },
				sessionToken,
			);
			return (response.versions || []).map((v) => ({
				version: v.version,
				keyVersionId: v.key_version_id,
				createdAt: v.created_at?.seconds || "",
				createdBy: v.created_by,
				deleted: v.deleted,
				destroyed: v.destroyed,
			}));
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`Vault History error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	// ─── Session service methods ──────────────────────────────────────

	public async issueSessionChallenge(certSerial: string): Promise<SessionChallenge> {
		try {
			const response = await this.rpcCall<{ nonce: Buffer | string; expires_at?: { seconds: string } }>(
				this.sessionStub,
				"IssueSessionChallenge",
				{ cert_serial: certSerial },
			);
			const nonce = Buffer.isBuffer(response.nonce) ? response.nonce : Buffer.from(response.nonce ?? "");
			return { nonce, expiresAt: response.expires_at?.seconds || "" };
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`Session IssueSessionChallenge error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	public async createSessionByCert(req: CreateSessionByCertRequest): Promise<CreateSessionResult> {
		try {
			const response = await this.rpcCall<GrpcCreateSessionResponse>(this.sessionStub, "CreateSession", {
				cert_auth: {
					cert_pem: req.certPem,
					signed_nonce: req.signedNonce,
					nonce: req.nonce,
				},
				scopes: req.scopes || [],
			});
			return {
				sessionToken: response.session_token,
				expiresAt: response.expires_at?.seconds || "",
				scopes: response.scopes,
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`Session CreateSessionByCert error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	/**
	 * Create a managed session (for web/OIDC-authenticated members).
	 */
	public async createSessionManaged(req: CreateSessionManagedRequest): Promise<CreateSessionResult> {
		await KMSClient.beforeTenantOp(req.orgId, "");
		try {
			const response = await this.rpcCall<GrpcCreateSessionResponse>(this.sessionStub, "CreateSession", {
				managed_auth: {
					member_id: req.memberId,
					org_id: req.orgId,
					cert_serial: req.certSerial,
				},
				scopes: req.scopes || [],
			});
			return {
				sessionToken: response.session_token,
				expiresAt: response.expires_at?.seconds || "",
				scopes: response.scopes,
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`Session CreateSession error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	/**
	 * Mint a KindMachine workload session via the org bootstrap (KindService)
	 * credential. Identity is taken from that session, not from this request.
	 */
	public async issueMachineSession(req: IssueMachineSessionRequest): Promise<CreateSessionResult> {
		await KMSClient.beforeTenantOp(req.orgId, req.appId);
		try {
			const response = await this.callForOrg<GrpcCreateSessionResponse>(this.sessionStub, "IssueMachineSession", {
				app_id: req.appId,
				env_id: req.envId ?? "",
				scopes: req.scopes || [],
			}, req.orgId);
			return {
				sessionToken: response.session_token,
				expiresAt: response.expires_at?.seconds || "",
				scopes: response.scopes,
			};
		} catch (error) {
			if (isGrpcUnimplemented(error)) {
				throw new AppError(
					"miniKMS sidecar does not support machine session issuance.",
					503,
					"MINIKMS_MACHINE_SESSION_UNAVAILABLE",
				);
			}
			if (error instanceof Error) {
				infoLogs(`Session IssueMachineSession error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	/**
	 * Validate a session token.
	 */
	public async validateSession(sessionToken: string): Promise<ValidateSessionResult> {
		try {
			const response = await this.rpcCallWithAuth<GrpcValidateSessionResponse>(this.sessionStub, "ValidateSession", {
				session_token: sessionToken,
			}, sessionToken);
			return {
				valid: response.valid,
				memberId: response.member_id,
				orgId: response.org_id,
				role: response.role,
				certSerial: response.cert_serial,
				scopes: response.scopes,
				expiresAt: response.expires_at?.seconds || "",
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`Session ValidateSession error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	/**
	 * Revoke a session token.
	 */
	public async revokeSession(sessionToken: string): Promise<boolean> {
		try {
			const response = await this.rpcCallWithAuth<GrpcRevokeSessionResponse>(this.sessionStub, "RevokeSession", {
				session_token: sessionToken,
			}, sessionToken);
			return response.success;
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`Session RevokeSession error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	/**
	 * Revoke all sessions for a member.
	 */
	public async revokeMemberSessions(memberId: string, orgId: string): Promise<number> {
		await KMSClient.beforeTenantOp(orgId, "");
		try {
			const response = await this.callForOrg<GrpcRevokeMemberSessionsResponse>(this.sessionStub, "RevokeMemberSessions", {
				member_id: memberId,
				org_id: orgId,
			}, orgId);
			return response.revoked_count;
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`Session RevokeMemberSessions error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	// ─── Data-key + tenant wrapping (Enterprise CMK) ──────────

	public async createDataKey(orgId: string, scopeId: string): Promise<CreateDataKeyResult> {
		await KMSClient.beforeTenantOp(orgId, scopeId);
		try {
			const response = await this.callForOrg<GrpcCreateDataKeyResponse>(this.kmsStub, "CreateDataKey", {
				tenant_id: orgId,
				scope_id: scopeId,
			}, orgId);
			return { keyVersionId: response.key_version_id, version: response.version };
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`KMS CreateDataKey error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	public async rotateDataKey(orgId: string, scopeId: string): Promise<RotateDataKeyResult> {
		await KMSClient.beforeTenantOp(orgId, scopeId);
		try {
			const response = await this.callForOrg<GrpcRotateDataKeyResponse>(this.kmsStub, "RotateDataKey", {
				tenant_id: orgId,
				scope_id: scopeId,
			}, orgId);
			return { newKeyVersionId: response.new_key_version_id };
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`KMS RotateDataKey error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	public async reEncrypt(
		orgId: string,
		scopeId: string,
		ciphertext: string,
		sourceAad: string,
		targetAad: string,
		sourceKeyVersionId: string,
	): Promise<ReEncryptResult> {
		await KMSClient.beforeTenantOp(orgId, scopeId);
		try {
			const response = await this.callForOrg<GrpcReEncryptResponse>(this.kmsStub, "ReEncrypt", {
				tenant_id: orgId,
				scope_id: scopeId,
				ciphertext,
				source_aad: sourceAad,
				target_aad: targetAad,
				source_key_version_id: sourceKeyVersionId,
			}, orgId);
			return { ciphertext: response.ciphertext, keyVersionId: response.key_version_id };
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`KMS ReEncrypt error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	public async getKeyInfo(orgId: string, scopeId: string): Promise<KeyInfoResult> {
		await KMSClient.beforeTenantOp(orgId, scopeId);
		try {
			const response = await this.callForOrg<GrpcGetKeyInfoResponse>(this.kmsStub, "GetKeyInfo", {
				tenant_id: orgId,
				scope_id: scopeId,
			}, orgId);
			return {
				keyVersionId: response.key_version_id,
				version: response.version,
				encryptionCount: Number(response.encryption_count),
				maxEncryptions: Number(response.max_encryptions),
				status: response.status,
			};
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`KMS GetKeyInfo error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			throw error;
		}
	}

	public async setTenantWrappingKey(input: {
		tenantId: string;
		kek: Buffer;
		kekVersion: number;
		allowRootUnwrap?: boolean;
	}): Promise<void> {
		if (!this.hasKmsMethod("SetTenantWrappingKey")) {
			throw new AppError(
				"miniKMS sidecar does not support tenant wrapping RPCs.",
				503,
				"CMK_SIDECAR_RPC_UNAVAILABLE",
			);
		}
		try {
			await this.callForOrg(this.kmsStub, "SetTenantWrappingKey", {
				tenant_id: input.tenantId,
				kek: input.kek,
				kek_version: input.kekVersion,
				allow_root_unwrap: input.allowRootUnwrap ?? false,
			}, input.tenantId, 30_000);
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`KMS SetTenantWrappingKey error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			mapTenantWrappingError(error);
		}
	}

	public async clearTenantWrappingKey(tenantId: string): Promise<void> {
		if (!this.hasKmsMethod("ClearTenantWrappingKey")) {
			throw new AppError(
				"miniKMS sidecar does not support tenant wrapping RPCs.",
				503,
				"CMK_SIDECAR_RPC_UNAVAILABLE",
			);
		}
		try {
			await this.callForOrg(this.kmsStub, "ClearTenantWrappingKey", { tenant_id: tenantId }, tenantId, 30_000);
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`KMS ClearTenantWrappingKey error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			mapTenantWrappingError(error);
		}
	}

	public async rewrapTenantDataKeys(input: {
		tenantId: string;
		target: RewrapTarget;
		allowRootUnwrap?: boolean;
	}): Promise<void> {
		if (!this.hasKmsMethod("RewrapTenantDataKeys")) {
			throw new AppError(
				"miniKMS sidecar does not support tenant wrapping RPCs.",
				503,
				"CMK_SIDECAR_RPC_UNAVAILABLE",
			);
		}
		try {
			// Minutes-scale: first attach/detach of a large tenant cannot finish in 10s.
			await this.callForOrg(this.kmsStub, "RewrapTenantDataKeys", {
				tenant_id: input.tenantId,
				target: input.target,
				allow_root_unwrap: input.allowRootUnwrap ?? false,
			}, input.tenantId, 5 * 60 * 1000);
		} catch (error) {
			if (error instanceof Error) {
				infoLogs(`KMS RewrapTenantDataKeys error: ${error.message}`, LogTypes.ERROR, "KMSClient");
			}
			mapTenantWrappingError(error);
		}
	}

	// ─── Private helpers ──────────────────────────────────────

	private readonly orgSessionEnsures = new Map<string, Promise<void>>();

	/**
	 * Organizations created before the session was stored have no admin credential.
	 * CreateOrgCA refreshes one for an existing organization. One refresh runs at a time.
	 */
	private ensureOrgBootstrapSession(orgId: string): Promise<void> {
		if (!orgId) return Promise.resolve();
		const pending = this.orgSessionEnsures.get(orgId);
		if (pending) return pending;
		const next = (async () => {
			if (await orgBootstrapSession(orgId)) return;
			try {
				await this.createOrgCA(orgId, orgId);
			} catch {
				// createOrgCA already logged the transport error.
			}
		})().finally(() => {
			this.orgSessionEnsures.delete(orgId);
		});
		this.orgSessionEnsures.set(orgId, next);
		return next;
	}

	/**
	 * Use the organization admin session from CreateOrgCA when this process has one.
	 * Older miniKMS images ignore a missing session and still accept the RPC.
	 */
	private async callForOrg<TRes>(
		stub: grpc.Client,
		method: string,
		request: Record<string, unknown>,
		orgId: string,
		timeoutMs = 10_000,
	): Promise<TRes> {
		await this.ensureOrgBootstrapSession(orgId);
		const session = requireUsableOrgSession(await orgBootstrapSession(orgId));
		return this.rpcCallWithAuth(stub, method, request, session.token, timeoutMs);
	}

	/** Promisify a unary gRPC call with a session token in metadata. */
	private rpcCallWithAuth<TRes>(
		stub: grpc.Client,
		method: string,
		request: Record<string, unknown>,
		sessionToken: string,
		timeoutMs = 10_000,
		omitInboundProof = false,
	): Promise<TRes> {
		const serviceNameMap = new Map<grpc.Client, string>([
			[this.kmsStub, "minikms.v1.KMSService"],
			[this.pkiStub, "minikms.v1.PKIService"],
			[this.vaultStub, "minikms.v1.VaultService"],
			[this.sessionStub, "minikms.v1.SessionService"],
			[this.healthStub, "grpc.health.v1.Health"],
		]);
		const serviceName = serviceNameMap.get(stub) ?? "unknown";
		const operation = grpcOperationAttributes(request);
		return withSpan(
			`grpc ${serviceName}/${method}`,
			{
				"rpc.system": "grpc",
				"rpc.service": serviceName,
				"rpc.method": method,
				"peer.service": "minikms",
				"minikms.operation": describeGrpcOperation(serviceName, method, request),
				...operation,
			},
			async (span) => {
				externalServiceCalls.add(1, { "peer.service": "minikms", "rpc.method": method });
				span.addEvent("minikms.grpc.request", operation);
				try {
					return await dispatchMinikmsUnary<TRes>(stub, method, request, timeoutMs, sessionToken, undefined, omitInboundProof);
				} catch (error) {
					recordGrpcFailure(span, serviceName, method, request, error);
					throw asMinikmsSessionError(error);
				}
			},
			SpanKind.CLIENT,
		);
	}

	/**
	 * Align the server's items with the request order. miniKMS already returns
	 * items in request order, but we tolerate reordering by matching on `key`
	 * when the lengths agree, and synthesise `internal` items for any missing
	 * key so callers always see one row per input key.
	 */
	private mapVaultBatchReadResponse(
		response: GrpcVaultBatchReadResponse,
		requestedKeys: string[],
	): VaultBatchReadItemResult[] {
		const items = response.items ?? [];
		const ordered =
			items.length === requestedKeys.length
			&& items.every((item, idx) => item.key === requestedKeys[idx])
				? items
				: this.reorderBatchItems(items, requestedKeys);
		return ordered.map(item => {
			if (item.error_code && item.error_code.length > 0) {
				return {
					key: item.key,
					errorCode: item.error_code,
					errorMessage: item.error_message || "",
				};
			}
			return { key: item.key, result: this.mapVaultReadResponse(item.entry as GrpcVaultReadResponse) };
		});
	}

	private reorderBatchItems(
		items: GrpcVaultBatchReadResponse["items"],
		requestedKeys: string[],
	): GrpcVaultBatchReadResponse["items"] {
		const byKey = new Map<string, GrpcVaultBatchReadResponse["items"][number]>();
		for (const item of items) {
			byKey.set(item.key, item);
		}
		return requestedKeys.map(key => byKey.get(key) ?? {
			key,
			error_code: "internal",
			error_message: "miniKMS BatchRead omitted this key from the response",
		});
	}

	/**
	 * Per-key `Read` fallback for a BatchRead-shaped request. Used when the
	 * sidecar answers UNIMPLEMENTED on BatchRead, or when a chunk fails with a
	 * non-UNIMPLEMENTED error — in both cases we want the earlier successful
	 * reads to survive instead of fanning the error across every key.
	 *
	 * Bounded concurrency keeps us from saturating the HTTP/2 channel when a
	 * list contains hundreds of keys. Per-key errors surface as `errorCode`
	 * items so the caller's env-redact / secret-PiT fallback keeps running
	 * for the keys that failed, preserving every key that did read cleanly.
	 */
	private async vaultReadFallbackMany(
		req: VaultBatchReadRequest,
		sessionToken: string,
	): Promise<VaultBatchReadItemResult[]> {
		if (req.keys.length === 0) return [];
		const concurrency = Math.min(VAULT_BATCH_READ_FALLBACK_CONCURRENCY, req.keys.length);
		const results = new Array<VaultBatchReadItemResult>(req.keys.length);
		let cursor = 0;
		const worker = async () => {
			while (true) {
				const idx = cursor++;
				if (idx >= req.keys.length) return;
				const key = req.keys[idx];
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
					results[idx] = { key, result };
				} catch (error) {
					// vaultRead normalises miniKMS "vault entry not found"
					// (INTERNAL + marker) to a real gRPC NOT_FOUND. A sidecar
					// that answers NOT_FOUND directly follows the same path.
					// Either way surface it as the "not_found" per-key code.
					if (isVaultEntryNotFound(error) || isGrpcNotFound(error)) {
						results[idx] = { key, errorCode: "not_found", errorMessage: "" };
						continue;
					}
					// Any other error gets isolated to this key so already-
					// succeeded reads in the same fallback survive. Caller
					// applies its placeholder / PiT fallback per failed key.
					results[idx] = {
						key,
						errorCode: classifyBatchReadErrorCode(error),
						errorMessage: error instanceof Error ? error.message : "",
					};
				}
			}
		};
		await Promise.all(Array.from({ length: concurrency }, worker));
		return results;
	}

	private mapVaultReadResponse(response: GrpcVaultReadResponse): VaultReadResult {
		return {
			id: response.id,
			orgId: response.org_id,
			scopeId: response.scope_id,
			entryType: response.entry_type,
			key: response.key,
			envTypeId: response.env_type_id || undefined,
			encryptedValue: Buffer.from(response.encrypted_value),
			keyVersionId: response.key_version_id,
			version: response.version,
			createdAt: response.created_at?.seconds || "",
			createdBy: response.created_by,
			memberWrapEphemeralPub: response.member_wrap_ephemeral_pub?.length
				? Buffer.from(response.member_wrap_ephemeral_pub) : undefined,
			memberWrappedOrgcaKey: response.member_wrapped_orgca_key?.length
				? Buffer.from(response.member_wrapped_orgca_key) : undefined,
		};
	}
}
