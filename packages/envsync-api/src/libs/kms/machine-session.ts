import { AppError } from "@/libs/errors";
import { KMSClient, type DecryptResult } from "@/libs/kms/client";
import { bootstrapSessionUsable } from "@/libs/kms/org-session";

const cache = new Map<string, string>();
const pending = new Map<string, Promise<string>>();

function cacheKey(orgId: string, appId: string): string {
	return `${orgId}:${appId}`;
}

function isRetryableSessionError(error: unknown): boolean {
	if (error instanceof AppError) {
		return error.code === "MINIKMS_SESSION_UNAVAILABLE";
	}
	if (!(error instanceof Error) || !("code" in error)) {
		return false;
	}
	const code = (error as { code?: unknown }).code;
	return code === 16 || code === 14;
}

export function invalidateMachineSession(orgId: string, appId: string): void {
	cache.delete(cacheKey(orgId, appId));
}

export function resetMachineSessionCacheForTests(): void {
	cache.clear();
	pending.clear();
}

/**
 * KindService bootstrap Decrypt needs a user DPoP proof under
 * MINIKMS_DPOP_MODE=enforce. MCP and other platform jobs have no Atrium
 * proof, so they mint a KindMachine workload session bound to `appId`
 * (Flagsmith: the envelope scope) and decrypt with that token instead.
 */
export async function getMachineSessionToken(orgId: string, appId: string): Promise<string> {
	if (!orgId || !appId) {
		throw new AppError(
			"miniKMS sidecar does not support machine session issuance.",
			503,
			"MINIKMS_MACHINE_SESSION_UNAVAILABLE",
		);
	}
	const key = cacheKey(orgId, appId);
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
	const next = (async () => {
		const client = await KMSClient.getInstance();
		const issued = await client.issueMachineSession({ orgId, appId });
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

export async function decryptWithMachineSession(
	orgId: string,
	appId: string,
	ciphertext: string,
	aad: string,
	keyVersionId: string,
): Promise<DecryptResult> {
	const client = await KMSClient.getInstance();
	const attempt = async () => {
		const token = await getMachineSessionToken(orgId, appId);
		return client.decryptWithSession(orgId, appId, ciphertext, aad, keyVersionId, token);
	};
	try {
		return await attempt();
	} catch (error) {
		if (!isRetryableSessionError(error)) {
			throw error;
		}
		invalidateMachineSession(orgId, appId);
		return await attempt();
	}
}
