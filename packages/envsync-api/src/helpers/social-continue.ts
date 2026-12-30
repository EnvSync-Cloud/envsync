import {
	createCipheriv,
	createDecipheriv,
	createHash,
	randomBytes,
} from "node:crypto";

import { CacheClient } from "@/libs/cache";
import { AppError } from "@/libs/errors";
import { config } from "@/utils/env";

/**
 * Short-lived, single-use, server-signed token used across the three-step
 * social-auth handshake on the landing card:
 *
 *   /social/continue  →  issues a token (0-membership or multi-membership paths)
 *   /social/onboard   →  consumes a token to provision the first org
 *   /social/select    →  consumes a token to pin a chosen membership
 *
 * The payload is `{auth_service_id, email, exp, jti}` encrypted with AES-256-GCM.
 * The key is derived from `ATRIUM_WEB_CLIENT_SECRET` (same root used by the
 * onboard bootstrap cipher), so rotating that secret invalidates every live
 * continue token — the intent for secret rotation.
 *
 * Single-use is enforced by a Redis `SETNX` on the `jti` in `consume…`. The
 * only reader that must not burn the token is the issuer itself; everything
 * else that holds a token is a terminal consumer.
 */

const AES_GCM = "aes-256-gcm";
// Ten minutes: long enough to type an organization name, short enough that a
// stolen token cannot survive beyond the user's active session.
const SOCIAL_CONTINUE_TTL_MS = 10 * 60 * 1000;
const SOCIAL_CONTINUE_JTI_PREFIX = "social:continue:jti:";

interface SocialContinueClaims {
	auth_service_id: string;
	email: string;
}

interface StoredClaims extends SocialContinueClaims {
	exp: number;
	jti: string;
}

function continueKey(): Buffer {
	// Separate salt from the onboard bootstrap key so a leak of one cipher's
	// plaintext cannot be reused to forge the other.
	return createHash("sha256")
		.update(config.ATRIUM_WEB_CLIENT_SECRET)
		.update("social-continue-v1")
		.digest();
}

export function issueSocialContinueToken(claims: SocialContinueClaims): string {
	const payload: StoredClaims = {
		auth_service_id: claims.auth_service_id,
		email: claims.email,
		exp: Date.now() + SOCIAL_CONTINUE_TTL_MS,
		jti: randomBytes(16).toString("base64url"),
	};
	const iv = randomBytes(12);
	const cipher = createCipheriv(AES_GCM, continueKey(), iv);
	const encrypted = Buffer.concat([
		cipher.update(JSON.stringify(payload), "utf8"),
		cipher.final(),
	]);
	const tag = cipher.getAuthTag();
	return Buffer.concat([iv, tag, encrypted]).toString("base64url");
}

function decryptSocialContinueToken(token: string): StoredClaims | null {
	try {
		const raw = Buffer.from(token, "base64url");
		if (raw.length < 29) return null;
		const iv = raw.subarray(0, 12);
		const tag = raw.subarray(12, 28);
		const encrypted = raw.subarray(28);
		const decipher = createDecipheriv(AES_GCM, continueKey(), iv);
		decipher.setAuthTag(tag);
		const plain = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
		const claims = JSON.parse(plain) as StoredClaims;
		if (
			typeof claims.auth_service_id !== "string" ||
			typeof claims.email !== "string" ||
			typeof claims.exp !== "number" ||
			typeof claims.jti !== "string"
		) {
			return null;
		}
		if (claims.exp <= Date.now()) return null;
		return claims;
	} catch {
		return null;
	}
}

/**
 * Decrypt and validate without burning the jti. Used only by the server-side
 * issuer to re-wrap claims before returning them in a different token.
 */
export function readSocialContinueToken(token: string): SocialContinueClaims | null {
	const claims = decryptSocialContinueToken(token);
	if (!claims) return null;
	return { auth_service_id: claims.auth_service_id, email: claims.email };
}

/**
 * Decrypt, validate, and claim the jti exactly once. Returns null if the
 * token is invalid, expired, or has already been used by another request.
 * Every terminal consumer (/social/onboard, /social/select) must use this.
 */
export async function consumeSocialContinueToken(
	token: string,
): Promise<SocialContinueClaims | null> {
	const claims = decryptSocialContinueToken(token);
	if (!claims) return null;
	const ttlSeconds = Math.max(1, Math.ceil((claims.exp - Date.now()) / 1000));
	const claimed = await singleUseStore.claim(
		`${SOCIAL_CONTINUE_JTI_PREFIX}${claims.jti}`,
		ttlSeconds,
	);
	if (!claimed) return null;
	return { auth_service_id: claims.auth_service_id, email: claims.email };
}

/**
 * Pluggable single-use / short-lock store. Production uses Redis `SETNX`;
 * mock tests swap in a process-local Map via `useSingleUseStoreForTests` so
 * `CacheClient.setNx` (which requires Redis) is never touched.
 */
export interface SingleUseStore {
	claim(key: string, ttlSeconds: number): Promise<boolean>;
	release(key: string): Promise<void>;
}

const redisSingleUseStore: SingleUseStore = {
	async claim(key, ttlSeconds) {
		try {
			return await CacheClient.setNx(key, "1", ttlSeconds);
		} catch {
			// Replay (key already present) is distinct from a store outage: Redis
			// returns `null`/`false` for the former but throws for the latter. We
			// re-throw here as 503 so routes can tell the two apart instead of
			// collapsing both to "invalid token".
			throw new AppError(
				"Social continue store is unavailable",
				503,
				"SOCIAL_STORE_UNAVAILABLE",
			);
		}
	},
	async release(key) {
		try {
			await CacheClient.del(key);
		} catch {
			// The lock expires by TTL; a release failure is not fatal.
		}
	},
};

let singleUseStore: SingleUseStore = redisSingleUseStore;

export function useSingleUseStoreForTests(store: SingleUseStore | null) {
	singleUseStore = store ?? redisSingleUseStore;
}

/**
 * Serialize a critical section by `key` across processes. Returns a release
 * function that must be called in `finally`. Returns `null` when another
 * caller already holds the key — the caller should return 409 to the client.
 */
export async function acquireSocialAuthLock(
	key: string,
	ttlSeconds: number,
): Promise<(() => Promise<void>) | null> {
	const claimed = await singleUseStore.claim(key, ttlSeconds);
	if (!claimed) return null;
	return async () => {
		await singleUseStore.release(key);
	};
}
