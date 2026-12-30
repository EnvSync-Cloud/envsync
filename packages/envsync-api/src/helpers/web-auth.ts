import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

import { config } from "@/utils/env";

const ACCESS_TOKEN_COOKIE = "access_token";
const REFRESH_TOKEN_COOKIE = "refresh_token";
const ID_TOKEN_COOKIE = "envsync_id_token";
const CSRF_COOKIE = "envsync_csrf";
const LOGIN_STATE_COOKIE = "envsync_login_state";
const ACTIVE_MEMBERSHIP_COOKIE = "envsync_active_membership";
const DPOP_COOKIE = "envsync_dpop";
const ONBOARD_COOKIE = "envsync_onboard";
// Scratch cookie used only between `POST /api/auth/social/select` and the
// subsequent `createWebLogin` call. The value is an opaque server-minted pin
// id (random 256-bit) that dereferences a Redis-backed `{sub, user_id}` record.
// The membership id itself is never on the wire, so the cookie cannot be
// tampered with to land in the wrong org, and a missing/invalid pin fails the
// authorize exchange closed rather than defaulting to the `last_login` winner.
const SOCIAL_PIN_COOKIE = "envsync_social_pin";
export const ONBOARD_NONCE_HEADER = "X-EnvSync-Onboard-Nonce";
export const ONBOARD_POLL_HEADER = "X-EnvSync-Onboard-Poll";

type SameSitePolicy = "Lax" | "Strict" | "None";

export interface WebSessionTokens {
	access_token: string;
	refresh_token?: string;
	expires_in?: number;
	refresh_expires_in?: number;
	id_token?: string;
}

export function shouldUseSecureCookies() {
	return config.NODE_ENV === "production" || config.DASHBOARD_URL.startsWith("https://");
}

export function sharedCookieDomain() {
	try {
		const hostname = new URL(config.DASHBOARD_URL).hostname;
		if (hostname === "localhost" || /^[0-9.]+$/.test(hostname) || hostname.includes(":")) {
			return undefined;
		}

		const parts = hostname.split(".");
		if (parts.length < 3) {
			return undefined;
		}

		return `.${parts.slice(1).join(".")}`;
	} catch {
		return undefined;
	}
}

export function webAuthCookiePolicy() {
	return {
		domain: sharedCookieDomain(),
		secure: shouldUseSecureCookies(),
		sameSite: "Lax" as SameSitePolicy,
		refresh: { httpOnly: true, path: "/api" },
		dpop: { httpOnly: false, path: "/" },
		csrf: { httpOnly: false, path: "/" },
	};
}

function cookieBaseOptions(path = "/api") {
	const domain = sharedCookieDomain();
	return {
		httpOnly: true,
		secure: shouldUseSecureCookies(),
		sameSite: "Lax" as SameSitePolicy,
		path,
		...(domain ? { domain } : {}),
	};
}

export function createCsrfToken() {
	return crypto.randomUUID();
}

export function readCsrfToken(c: Context) {
	return getCookie(c, CSRF_COOKIE);
}

export function readAccessToken(c: Context) {
	return getCookie(c, ACCESS_TOKEN_COOKIE);
}

export function readLoginState(c: Context) {
	return getCookie(c, LOGIN_STATE_COOKIE);
}

export function readActiveMembershipCookie(c: Context) {
	return getCookie(c, ACTIVE_MEMBERSHIP_COOKIE);
}

export function readRefreshToken(c: Context) {
	return getCookie(c, REFRESH_TOKEN_COOKIE);
}

export function readIdToken(c: Context) {
	return getCookie(c, ID_TOKEN_COOKIE);
}

function deleteAuthCookie(c: Context, name: string) {
	const domain = sharedCookieDomain();
	for (const path of ["/", "/api"]) {
		deleteCookie(c, name, { path });
		if (domain) {
			deleteCookie(c, name, { path, domain });
		}
	}
}

export function clearWebAuthCookies(c: Context) {
	for (const cookieName of [
		ACCESS_TOKEN_COOKIE,
		REFRESH_TOKEN_COOKIE,
		ID_TOKEN_COOKIE,
		CSRF_COOKIE,
		LOGIN_STATE_COOKIE,
		ACTIVE_MEMBERSHIP_COOKIE,
		DPOP_COOKIE,
		SOCIAL_PIN_COOKIE,
	]) {
		deleteAuthCookie(c, cookieName);
	}
}

export function setSocialPinCookie(c: Context, pinId: string) {
	setCookie(c, SOCIAL_PIN_COOKIE, pinId, {
		...cookieBaseOptions("/api"),
		// The createWebLogin handoff follows the select response within the same
		// click; 10 minutes covers IdP latency and a single retry without
		// meaningfully extending the attacker window. Cleared on consume.
		maxAge: 10 * 60,
	});
}

export function readSocialPinCookie(c: Context) {
	return getCookie(c, SOCIAL_PIN_COOKIE);
}

export function clearSocialPinCookie(c: Context) {
	deleteAuthCookie(c, SOCIAL_PIN_COOKIE);
}

export function setOnboardCookie(c: Context, nonce: string, maxAgeSeconds: number) {
	setCookie(c, ONBOARD_COOKIE, nonce, {
		...cookieBaseOptions("/api"),
		maxAge: Math.max(maxAgeSeconds, 1),
	});
}

export function readOnboardCookie(c: Context) {
	return getCookie(c, ONBOARD_COOKIE);
}

export function clearOnboardCookie(c: Context) {
	deleteAuthCookie(c, ONBOARD_COOKIE);
}

export function setLoginStateCookie(c: Context, state: string) {
	setCookie(c, LOGIN_STATE_COOKIE, state, {
		...cookieBaseOptions("/api"),
		maxAge: 10 * 60,
	});
}

export function setActiveMembershipCookie(c: Context, userId: string, maxAge = 7 * 24 * 60 * 60) {
	setCookie(c, ACTIVE_MEMBERSHIP_COOKIE, userId, {
		...cookieBaseOptions("/api"),
		maxAge,
	});
}

export function setWebAuthCookies(
	c: Context,
	tokens: WebSessionTokens,
	options?: { includeAccessToken?: boolean },
) {
	const csrfToken = createCsrfToken();
	const csrfDomain = sharedCookieDomain();
	const includeAccessToken = options?.includeAccessToken !== false;

	if (includeAccessToken) {
		setCookie(c, ACCESS_TOKEN_COOKIE, tokens.access_token, {
			...cookieBaseOptions("/api"),
			maxAge: Math.max(tokens.expires_in ?? 900, 60),
		});
	} else {
		deleteAuthCookie(c, ACCESS_TOKEN_COOKIE);
	}

	if (tokens.refresh_token) {
		setCookie(c, REFRESH_TOKEN_COOKIE, tokens.refresh_token, {
			...cookieBaseOptions("/api"),
			maxAge: Math.max(tokens.refresh_expires_in ?? 7 * 24 * 60 * 60, 60),
		});
	} else {
		const domain = sharedCookieDomain();
		deleteCookie(c, REFRESH_TOKEN_COOKIE, { path: "/api" });
		deleteCookie(c, REFRESH_TOKEN_COOKIE, { path: "/" });
		if (domain) {
			deleteCookie(c, REFRESH_TOKEN_COOKIE, { path: "/api", domain });
		}
	}

	setCookie(c, CSRF_COOKIE, csrfToken, {
		httpOnly: false,
		secure: shouldUseSecureCookies(),
		sameSite: "Lax",
		path: "/",
		...(csrfDomain ? { domain: csrfDomain } : {}),
		maxAge: Math.max(tokens.refresh_expires_in ?? 7 * 24 * 60 * 60, 60),
	});

	if (tokens.id_token) {
		setCookie(c, ID_TOKEN_COOKIE, tokens.id_token, {
			...cookieBaseOptions("/api"),
			maxAge: Math.max(tokens.refresh_expires_in ?? 7 * 24 * 60 * 60, 60),
		});
	}

	if (includeAccessToken) {
		deleteAuthCookie(c, DPOP_COOKIE);
	} else {
		setCookie(c, DPOP_COOKIE, "1", {
			httpOnly: false,
			secure: shouldUseSecureCookies(),
			sameSite: "Lax",
			path: "/",
			...(csrfDomain ? { domain: csrfDomain } : {}),
			maxAge: Math.max(tokens.refresh_expires_in ?? 7 * 24 * 60 * 60, 60),
		});
	}

	deleteAuthCookie(c, LOGIN_STATE_COOKIE);
}
