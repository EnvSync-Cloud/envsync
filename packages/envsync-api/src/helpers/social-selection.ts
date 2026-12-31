import { randomBytes } from "node:crypto";

import { CacheClient } from "@/libs/cache";
import { AppError } from "@/libs/errors";

/**
 * Server-side binding for the organization picked in the social chooser.
 *
 * The browser never shares that choice through a cookie. `POST /social/select`
 * returns an opaque pin id in the JSON body. The tab that picked the
 * organization sends that id on its own `createWebLogin` request. Two tabs
 * therefore cannot overwrite each other.
 *
 *   social:pin:<pin_id>   `{sub, user_id}`
 *     Minted by select after the ownership check. `createWebLogin` consumes
 *     it with GETDEL. A presented pin whose row is missing, expired, already
 *     consumed, or unreadable fails the request closed. No authorize URL is
 *     minted, so the hop cannot fall through to the `last_login` winner.
 *
 *   social:state:<state>  `{sub, user_id}`
 *     Written only after a pin was consumed, under an OAuth `state` that
 *     carries a chooser prefix. The exchange GETDELs it and requires the
 *     directory subject and the membership. A chooser state with no row
 *     fails closed. A state without the prefix and no row means this hop
 *     never presented a pin (ordinary sign-in) and may use `last_login`.
 */

const SOCIAL_PIN_PREFIX = "social:pin:";
const SOCIAL_STATE_PREFIX = "social:state:";
const CHOOSER_STATE_PREFIX = "sel.";
// 32 random bytes, base64url, no padding.
const SOCIAL_PIN_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const SOCIAL_PIN_TTL_SECONDS = 10 * 60;
const SOCIAL_STATE_TTL_SECONDS = 10 * 60;

export const SOCIAL_PIN_INVALID_CODE = "SOCIAL_PIN_INVALID";
export const SOCIAL_PIN_INVALID_MESSAGE =
	"Organization selection expired or was already used. Choose the organization again.";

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

function throwPinInvalid(): never {
	throw new AppError(SOCIAL_PIN_INVALID_MESSAGE, 401, SOCIAL_PIN_INVALID_CODE);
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

/** Atomically read + delete a pin record. Null means the row is unusable. */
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

/**
 * Redeem a pin the client presented on this tab's login request.
 * Missing, expired, replayed, and malformed pins fail closed.
 */
export async function requireSocialSelectionPin(
	pinId: string,
): Promise<SocialSelectionClaims> {
	if (!SOCIAL_PIN_ID_PATTERN.test(pinId)) {
		throwPinInvalid();
	}
	const claims = await consumeSocialSelectionPin(pinId);
	if (!claims) {
		throwPinInvalid();
	}
	return claims;
}

/** True when this authorize state was minted for a consumed social pin. */
export function oauthStateRequiresSelection(state: string): boolean {
	return state.startsWith(CHOOSER_STATE_PREFIX);
}

/**
 * Bind a redeemed pin to a fresh authorize state. The returned state is what
 * goes in the login-state cookie and the authorize URL. The prefix survives
 * GETDEL, so a later exchange can tell "pin was presented" from "no chooser".
 */
export async function bindSocialSelectionToOAuthState(
	baseState: string,
	claims: SocialSelectionClaims,
): Promise<string> {
	const state = `${CHOOSER_STATE_PREFIX}${baseState}`;
	await pinSelectionToState(state, claims);
	return state;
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
