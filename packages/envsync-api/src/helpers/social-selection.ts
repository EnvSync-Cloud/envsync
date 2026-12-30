import { randomBytes } from "node:crypto";

import { CacheClient } from "@/libs/cache";
import { AppError } from "@/libs/errors";

/**
 * Server-side binding for the "which organization did the user pick in the
 * social chooser?" signal. Replaces an older cross-tab cookie that carried the
 * membership id in clear and defaulted to `users[0]` on any tampering.
 *
 * Two staged records, both Redis-backed with short TTLs:
 *
 *   social:pin:<pin_id>   `{sub, user_id}`
 *     Minted by POST /api/auth/social/select after the ownership check.
 *     The `pin_id` is only ever referenced through an opaque, HttpOnly
 *     `envsync_social_pin` cookie on the API host. createWebLogin consumes
 *     it via GETDEL.
 *
 *   social:state:<state>  `{sub, user_id}`
 *     Minted by createWebLogin after it consumed the pin. Keys the selection
 *     to the exact authorize `state` the browser will reflect back. bind
 *     reads it via GETDEL and enforces that `sub` matches the verified token
 *     subject and that `user_id` is still an active membership of that sub.
 *     A missing record is treated as "no selection presented" — not as a
 *     fail-closed error — because non-social sign-ins hit the same path.
 */

const SOCIAL_PIN_PREFIX = "social:pin:";
const SOCIAL_STATE_PREFIX = "social:state:";
// Pin TTL is slightly longer than the state TTL so the operator can tolerate
// one retry after tabbing away from the chooser without re-running the whole
// ticket exchange. Both are tight enough that a stolen record expires with
// the user's browsing session.
const SOCIAL_PIN_TTL_SECONDS = 10 * 60;
const SOCIAL_STATE_TTL_SECONDS = 10 * 60;

export interface SocialSelectionClaims {
	sub: string;
	user_id: string;
}

function encodeClaims(claims: SocialSelectionClaims): string {
	return JSON.stringify({ sub: claims.sub, user_id: claims.user_id });
}

function decodeClaims(raw: string | null): SocialSelectionClaims | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as Partial<SocialSelectionClaims>;
		if (typeof parsed.sub !== "string" || typeof parsed.user_id !== "string") {
			return null;
		}
		if (!parsed.sub || !parsed.user_id) return null;
		return { sub: parsed.sub, user_id: parsed.user_id };
	} catch {
		return null;
	}
}

function throwStoreUnavailable(): never {
	throw new AppError(
		"Social selection store is unavailable",
		503,
		"SOCIAL_STORE_UNAVAILABLE",
	);
}

/** Persist a pin record and return its opaque id. */
export async function issueSocialSelectionPin(
	claims: SocialSelectionClaims,
): Promise<string> {
	const pinId = randomBytes(32).toString("base64url");
	try {
		await CacheClient.set(
			`${SOCIAL_PIN_PREFIX}${pinId}`,
			encodeClaims(claims),
			SOCIAL_PIN_TTL_SECONDS,
		);
	} catch {
		throwStoreUnavailable();
	}
	return pinId;
}

/** Atomically read + delete a pin record. */
export async function consumeSocialSelectionPin(
	pinId: string,
): Promise<SocialSelectionClaims | null> {
	let raw: string | null;
	try {
		raw = await CacheClient.getdel(`${SOCIAL_PIN_PREFIX}${pinId}`);
	} catch {
		throwStoreUnavailable();
	}
	return decodeClaims(raw);
}

/** Pin the selection to this authorize state, so bind can look it up later. */
export async function pinSelectionToState(
	state: string,
	claims: SocialSelectionClaims,
): Promise<void> {
	try {
		await CacheClient.set(
			`${SOCIAL_STATE_PREFIX}${state}`,
			encodeClaims(claims),
			SOCIAL_STATE_TTL_SECONDS,
		);
	} catch {
		throwStoreUnavailable();
	}
}

/** Atomically read + delete the state-bound selection. */
export async function consumeStateSelection(
	state: string,
): Promise<SocialSelectionClaims | null> {
	let raw: string | null;
	try {
		raw = await CacheClient.getdel(`${SOCIAL_STATE_PREFIX}${state}`);
	} catch {
		throwStoreUnavailable();
	}
	return decodeClaims(raw);
}
