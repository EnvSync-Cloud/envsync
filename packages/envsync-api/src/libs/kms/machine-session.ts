import { AppError } from "@/libs/errors";
import { KMSClient, type DecryptResult, type EncryptResult } from "@/libs/kms/client";
import { bootstrapSessionUsable } from "@/libs/kms/org-session";

const cache = new Map<string, string>();
const pending = new Map<string, Promise<string>>();
/** After a failed reissue+decrypt, wait before issuing again for this subject. */
const reissueBackoffUntil = new Map<string, number>();

let reissueBackoffMs = 1_000;
let nowMs = () => Date.now();

/**
 * Thrown only by the local reissue cooldown. Same public code as a mapped
 * miniKMS UNAUTHENTICATED/UNAVAILABLE so callers still see 503, but the
 * decrypt retry must not treat this as a new issuance failure (that would
 * push the deadline forward on every blocked request).
 */
export class MachineSessionBackoffError extends AppError {
	constructor() {
		super(
			"miniKMS session is not available.",
			503,
			"MINIKMS_SESSION_UNAVAILABLE",
		);
	}
}

function cacheKey(orgId: string, appId: string, scopes?: readonly string[]): string {
	const scopeKey = scopes && scopes.length > 0 ? [...scopes].sort().join(",") : "";
	return scopeKey ? `${orgId}:${appId}:${scopeKey}` : `${orgId}:${appId}`;
}

function isRetryableSessionError(error: unknown): boolean {
	if (error instanceof MachineSessionBackoffError) {
		return false;
	}
	if (error instanceof AppError) {
		return error.code === "MINIKMS_SESSION_UNAVAILABLE";
	}
	if (!(error instanceof Error) || !("code" in error)) {
		return false;
	}
	const code = (error as { code?: unknown }).code;
	return code === 16 || code === 14;
}

export function invalidateMachineSession(
	orgId: string,
	appId: string,
	expectedToken?: string,
	scopes?: readonly string[],
): void {
	const key = cacheKey(orgId, appId, scopes);
	if (expectedToken !== undefined && cache.get(key) !== expectedToken) {
		return;
	}
	cache.delete(key);
}

export function resetMachineSessionCacheForTests(): void {
	cache.clear();
	pending.clear();
	reissueBackoffUntil.clear();
	reissueBackoffMs = 1_000;
	nowMs = () => Date.now();
}

export function setMachineSessionReissueBackoffForTests(ms: number): void {
	reissueBackoffMs = ms;
}

export function setMachineSessionNowForTests(clock: () => number): void {
	nowMs = clock;
}

/**
 * Encrypt requires `vault:write`. A default machine token is `vault:read`
 * only, which miniKMS rejects on Encrypt. Decrypt callers omit scopes.
 */
const MACHINE_ENCRYPT_SCOPES = ["vault:write"] as const;

/**
 * KindService bootstrap Decrypt needs a user DPoP proof under
 * MINIKMS_DPOP_MODE=enforce. MCP and other platform jobs have no Atrium
 * proof, so they mint a KindMachine workload session bound to `appId`
 * (Flagsmith: the envelope scope) and decrypt with that token instead.
 *
 * `scopes` selects a separate cached token. Encrypt passes vault:write.
 * The session is not environment-bound: raw KMS Encrypt and Decrypt reject
 * a machine token whose env claim is set, because those RPCs have no env
 * field. scope_id on the data call must equal this app id.
 */
export async function getMachineSessionToken(
	orgId: string,
	appId: string,
	scopes?: readonly string[],
): Promise<string> {
	if (!orgId || !appId) {
		throw new AppError(
			"miniKMS sidecar does not support machine session issuance.",
			503,
			"MINIKMS_MACHINE_SESSION_UNAVAILABLE",
		);
	}
	const key = cacheKey(orgId, appId, scopes);
	const cached = cache.get(key);
	if (cached && bootstrapSessionUsable(cached)) {
		return cached;
	}
	if (cached) {
		cache.delete(key);
	}
	const inFlight = pending.get(key);
	if (inFlight) {
		return inFlight;
	}
	const backoffUntil = reissueBackoffUntil.get(key) ?? 0;
	if (nowMs() < backoffUntil) {
		throw new MachineSessionBackoffError();
	}
	const next = (async () => {
		const client = await KMSClient.getInstance();
		const issued = await client.issueMachineSession({
			orgId,
			appId,
			scopes: scopes ? [...scopes] : undefined,
		});
		if (!issued.sessionToken) {
			throw new AppError(
				"miniKMS session is not available.",
				503,
				"MINIKMS_SESSION_UNAVAILABLE",
			);
		}
		cache.set(key, issued.sessionToken);
		return issued.sessionToken;
	})().finally(() => {
		pending.delete(key);
	});
	pending.set(key, next);
	return next;
}

async function callWithMachineSession<T>(
	orgId: string,
	appId: string,
	scopes: readonly string[] | undefined,
	op: (client: KMSClient, token: string) => Promise<T>,
): Promise<T> {
	const client = await KMSClient.getInstance();
	let usedToken: string | undefined;
	const attempt = async () => {
		const token = await getMachineSessionToken(orgId, appId, scopes);
		usedToken = token;
		return op(client, token);
	};
	try {
		const opened = await attempt();
		reissueBackoffUntil.delete(cacheKey(orgId, appId, scopes));
		return opened;
	} catch (error) {
		if (!isRetryableSessionError(error)) {
			throw error;
		}
		invalidateMachineSession(orgId, appId, usedToken, scopes);
		try {
			const opened = await attempt();
			reissueBackoffUntil.delete(cacheKey(orgId, appId, scopes));
			return opened;
		} catch (retryError) {
			if (!(retryError instanceof MachineSessionBackoffError)) {
				reissueBackoffUntil.set(cacheKey(orgId, appId, scopes), nowMs() + reissueBackoffMs);
			}
			throw retryError;
		}
	}
}

export async function decryptWithMachineSession(
	orgId: string,
	appId: string,
	ciphertext: string,
	aad: string,
	keyVersionId: string,
): Promise<DecryptResult> {
	return callWithMachineSession(orgId, appId, undefined, (client, token) =>
		client.decryptWithSession(orgId, appId, ciphertext, aad, keyVersionId, token),
	);
}

/**
 * KindService Encrypt needs a forwarded Atrium token and DPoP proof under
 * MINIKMS_DPOP_MODE=enforce. Hosted signup and invite acceptance only have
 * an onboard nonce, so they mint a KindMachine session bound to `appId`
 * (the certificate id) with no env claim and encrypt with that token.
 * `encryptWithSession` sets omitInboundProof.
 */
export async function encryptWithMachineSession(
	orgId: string,
	appId: string,
	plaintext: string,
	aad: string,
): Promise<EncryptResult> {
	return callWithMachineSession(orgId, appId, MACHINE_ENCRYPT_SCOPES, (client, token) =>
		client.encryptWithSession(orgId, appId, plaintext, aad, token),
	);
}
