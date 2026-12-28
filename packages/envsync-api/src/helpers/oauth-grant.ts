import { ValidationError } from "@/libs/errors";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const WEB_CALLBACK_SUFFIX = "/org/agent-access/oauth/callback";

function redirectInvalid(): never {
	throw new ValidationError("The OAuth redirect URI is not valid.", "ACCESS_OAUTH_REDIRECT_INVALID");
}

/**
 * Redirect URIs the connector OAuth dance may send to a provider.
 * CLI `/callback` is loopback-only. The dashboard callback path is allowed
 * on loopback, or on the configured dashboard origin (http in local/dev).
 */
export function assertOAuthRedirectUri(raw: string, dashboardOrigin?: string): string {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		redirectInvalid();
	}
	if (url.username || url.password || url.hash || url.search) {
		redirectInvalid();
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		redirectInvalid();
	}
	const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
	const loopback = LOOPBACK_HOSTS.has(host);
	const cliPath = url.pathname === "/callback";
	const webPath = url.pathname === WEB_CALLBACK_SUFFIX;
	if (cliPath) {
		if (!loopback) redirectInvalid();
		return url.toString();
	}
	if (!webPath) redirectInvalid();
	if (loopback) return url.toString();
	if (!dashboardOrigin) redirectInvalid();
	let allowed: URL;
	try {
		allowed = new URL(dashboardOrigin);
	} catch {
		redirectInvalid();
	}
	if (url.origin !== allowed.origin) redirectInvalid();
	return url.toString();
}

export type ParsedOAuthToken = {
	access_token: string;
	refresh_token?: string;
	expires_in?: number;
};

function asRecord(value: unknown): Record<string, unknown> | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	return value as Record<string, unknown>;
}

function textField(value: unknown): string | undefined {
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function expiresInField(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.floor(value);
	if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
	return undefined;
}

/**
 * Slack user-token JSON is `{ ok, access_token }`. Nested `authed_user`
 * covers the bot+user shape. `ok: false` is a failed grant even on HTTP 200.
 */
export function parseOAuthTokenResponse(value: unknown): ParsedOAuthToken | null {
	const body = asRecord(value);
	if (!body) return null;
	if (body.ok === false) return null;
	const nested = asRecord(body.authed_user);
	const access = textField(body.access_token) ?? textField(nested?.access_token);
	if (!access) return null;
	const refresh = textField(body.refresh_token) ?? textField(nested?.refresh_token);
	const expiresIn = expiresInField(body.expires_in) ?? expiresInField(nested?.expires_in);
	return {
		access_token: access,
		...(refresh ? { refresh_token: refresh } : {}),
		...(expiresIn !== undefined ? { expires_in: expiresIn } : {}),
	};
}

export type ConnectorOAuthConfig = {
	resource?: string;
	scope_param?: "scope" | "user_scope";
	dcr?: boolean;
	token_auth?: "client_secret_post" | "none";
	registration_endpoint?: string;
};

export function parseOAuthConfig(value: unknown): ConnectorOAuthConfig {
	const body = asRecord(value);
	if (!body) return {};
	const config: ConnectorOAuthConfig = {};
	if (typeof body.resource === "string" && body.resource.length > 0 && body.resource.length <= 500) {
		config.resource = body.resource;
	}
	if (body.scope_param === "scope" || body.scope_param === "user_scope") {
		config.scope_param = body.scope_param;
	}
	if (body.dcr === true) config.dcr = true;
	if (body.token_auth === "client_secret_post" || body.token_auth === "none") {
		config.token_auth = body.token_auth;
	}
	if (
		typeof body.registration_endpoint === "string"
		&& body.registration_endpoint.length > 0
		&& body.registration_endpoint.length <= 500
	) {
		config.registration_endpoint = body.registration_endpoint;
	}
	return config;
}

export const OAUTH_REFRESH_SKEW_MS = 120_000;

export function accessTokenNeedsRefresh(expiresAt: number | undefined, now = Date.now()): boolean {
	if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return false;
	return expiresAt <= now + OAUTH_REFRESH_SKEW_MS;
}

export function expiresAtFromExpiresIn(expiresIn: number | undefined, now = Date.now()): number | undefined {
	if (typeof expiresIn !== "number" || !Number.isFinite(expiresIn) || expiresIn <= 0) return undefined;
	return now + expiresIn * 1000;
}
