import { randomBytes } from "node:crypto";

import { ForbiddenError } from "@/libs/errors";
import { config } from "@/utils/env";

/** Scopes the browser step-up authorize request asks Atrium for. */
export const STEP_UP_OAUTH_SCOPE = "openid email profile step_up";

export const STEP_UP_STATE_PREFIX = "su_";

/** Elevation recorded by EnvSync after a completed browser step-up. */
export const STEP_UP_ELEVATION_MS = 5 * 60 * 1000;

/** Single-use authorize state lifetime. Matches the web login state TTL. */
export const STEP_UP_STATE_TTL_MS = 10 * 60 * 1000;

export const STEP_UP_RETURN_PATH = "/org/agent-access";

const STEP_UP_STATE_PATTERN = /^su_[A-Za-z0-9_-]{32,128}$/;

/**
 * Confirmed device thumbprint. Blank is not a session: login tokens, API keys,
 * and cookie-only callers would otherwise share `session_key = ""`.
 */
export function boundSessionKey(sessionKey: string | null | undefined): string | null {
	if (typeof sessionKey !== "string") return null;
	const key = sessionKey.trim();
	return key.length > 0 ? key : null;
}

/** Step-up may be stored and read only for a device-bound session. */
export function requireBoundSessionKey(sessionKey: string | null | undefined): string {
	const key = boundSessionKey(sessionKey);
	if (!key) {
		throw new ForbiddenError(
			"A device-bound session is required for step-up.",
			"STEP_UP_REQUIRED",
		);
	}
	return key;
}

/** Fresh `su_` state. Callers that store a transaction must persist this value. */
export function createStepUpState(): string {
	return `${STEP_UP_STATE_PREFIX}${randomBytes(32).toString("base64url")}`;
}

export function isStepUpState(value: string): boolean {
	return STEP_UP_STATE_PATTERN.test(value);
}

/**
 * Same-origin return path after step-up. Anything else stays on Agent Access
 * so a stored state cannot send the browser to another site.
 */
export function safeStepUpReturnPath(value: unknown): string {
	if (typeof value !== "string") return STEP_UP_RETURN_PATH;
	const text = value.trim();
	if (!text || text.length > 200) return STEP_UP_RETURN_PATH;
	if (!text.startsWith("/") || text.startsWith("//")) return STEP_UP_RETURN_PATH;
	if (text.includes("\\") || text.includes("://")) return STEP_UP_RETURN_PATH;
	if (/[\u0000-\u001f]/.test(text)) return STEP_UP_RETURN_PATH;
	return text;
}

/**
 * Atrium authorize URL for step-up. A missing or empty state gets a fresh
 * `su_` value that is not stored; Agent Vault passes the state it persisted.
 * `max_age=0` is included for clients that honour it.
 */
export function stepUpAuthorizeUrl(state?: string): string {
	const issuer = (config.ATRIUM_PUBLIC_URL || config.ATRIUM_ISSUER || "").replace(/\/$/, "");
	const nonce = state && state.length > 0 ? state : createStepUpState();
	const params = new URLSearchParams({
		client_id: config.ATRIUM_WEB_CLIENT_ID,
		response_type: "code",
		redirect_uri: config.ATRIUM_WEB_CALLBACK_URL,
		state: nonce,
		prompt: "login",
		max_age: "0",
		scope: STEP_UP_OAUTH_SCOPE,
	});
	return `${issuer}/oauth/authorize?${params.toString()}`;
}
