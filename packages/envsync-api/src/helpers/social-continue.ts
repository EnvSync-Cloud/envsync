import {
	createCipheriv,
	createDecipheriv,
	createHash,
	randomBytes,
} from "node:crypto";

import { config } from "@/utils/env";

/**
 * Short-lived, server-signed token used across the three-step social-auth
 * handshake on the landing card:
 *
 *   /social/continue  →  issues a token (0-membership or multi-membership paths)
 *   /social/onboard   →  consumes a token to provision the first org
 *   /social/select    →  consumes a token to pin a chosen membership
 *
 * The payload is `{auth_service_id, email, exp}` encrypted with AES-256-GCM.
 * The key is derived from `ATRIUM_WEB_CLIENT_SECRET` (same root used by the
 * onboard bootstrap cipher), so rotating that secret invalidates every live
 * continue token — the intent for secret rotation.
 */

const AES_GCM = "aes-256-gcm";
// Ten minutes: long enough to type an organization name, short enough that a
// stolen token cannot survive beyond the user's active session.
const SOCIAL_CONTINUE_TTL_MS = 10 * 60 * 1000;

interface SocialContinueClaims {
	auth_service_id: string;
	email: string;
}

interface StoredClaims extends SocialContinueClaims {
	exp: number;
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

export function readSocialContinueToken(token: string): SocialContinueClaims | null {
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
			typeof claims.exp !== "number"
		) {
			return null;
		}
		if (claims.exp <= Date.now()) return null;
		return { auth_service_id: claims.auth_service_id, email: claims.email };
	} catch {
		return null;
	}
}
