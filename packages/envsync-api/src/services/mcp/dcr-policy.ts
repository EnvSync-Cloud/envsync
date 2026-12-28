/**
 * Open registration rules for MCP clients.
 *
 * Atrium serves POST /oauth/register. This module is the policy the MCP
 * service can apply to a registration body, plus the discovery rule for
 * registration_endpoint. MCP_DCR_ENABLED defaults on when the variable is
 * unset, matching Atrium registration.dcr_enabled. A present value is on only
 * for the exact string "true". The deploy renderer uses the same rule.
 *
 * A redirect is accepted when it is http or https on localhost, 127.0.0.1, or
 * [::1], any port, or when it is an exact https callback on
 * MCP_DCR_REDIRECT_ALLOWLIST. Fragments, wildcards, and userinfo are rejected.
 * Public http callbacks stay rejected even if they appear on the allow-list.
 */

export const DCR_RATE_LIMIT_MAX_DEFAULT = 10;
export const DCR_RATE_LIMIT_WINDOW_MS_DEFAULT = 60_000;

/**
 * Discovery flag for MCP_DCR_ENABLED.
 * Unset is on, so an omitted value matches Atrium's default dcr_enabled true.
 * A present value is on only when it is exactly "true". "false" and "TRUE" are off.
 */
export function mcpDcrEnabledFromEnv(value: string | undefined): boolean {
	if (value === undefined) return true;
	return value === "true";
}

const REDIRECT_URI_MAX_LENGTH = 2048;
const ALLOWLIST_MAX_LENGTH = 8_000;
const MAX_REDIRECTS = 10;
const LIMITER_BUCKET_CAP = 4_096;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

export type DcrPolicy = {
	enabled: boolean;
	redirectAllowlist: readonly string[];
	rateLimitMax: number;
	rateLimitWindowMs: number;
};

export type DcrClientError = "invalid_redirect_uri" | "invalid_client_metadata";

export type DcrRejection = {
	ok: false;
	status: 400 | 403 | 429;
	error: DcrClientError | "registration_disabled" | "too_many_requests";
	error_description: string;
	retry_after_seconds?: number;
};

export type DcrAcceptance = {
	ok: true;
	redirect_uris: string[];
	token_endpoint_auth_method: "none";
	code_challenge_method: "S256";
	consent_required: true;
};

export type DcrReview = DcrAcceptance | DcrRejection;

export type DcrRateLimitDecision =
	| { ok: true }
	| { ok: false; retry_after_seconds: number };

export type DcrRateLimiter = {
	take(ip: string, now: number): DcrRateLimitDecision;
	reset(): void;
};

type Bucket = { start: number; count: number };

function invalidRedirect(error_description: string): DcrRejection {
	return { ok: false, status: 400, error: "invalid_redirect_uri", error_description };
}

function invalidMetadata(error_description: string): DcrRejection {
	return { ok: false, status: 400, error: "invalid_client_metadata", error_description };
}

function hostnameOf(url: URL): string {
	return url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
}

function isLoopbackHost(hostname: string): boolean {
	return LOOPBACK_HOSTS.has(hostname);
}

function hasControlOrSpace(value: string): boolean {
	for (let index = 0; index < value.length; index += 1) {
		const code = value.charCodeAt(index);
		if (code <= 32 || code === 127) return true;
	}
	return false;
}

/** Shape check shared by client redirects and allow-list entries. */
function redirectShapeIssue(raw: string): DcrRejection | null {
	if (raw.length === 0 || raw.trim() === "") {
		return invalidRedirect("Redirect URI must be an absolute http or https URL.");
	}
	if (raw.length > REDIRECT_URI_MAX_LENGTH) {
		return invalidRedirect("Redirect URI is too long.");
	}
	if (raw.includes("#")) {
		return invalidRedirect("Redirect URI must not include a fragment.");
	}
	if (raw.includes("*")) {
		return invalidRedirect("Redirect URI must not include a wildcard.");
	}
	if (raw.includes("\\") || hasControlOrSpace(raw)) {
		return invalidRedirect("Redirect URI must be an absolute http or https URL.");
	}
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return invalidRedirect("Redirect URI must be an absolute http or https URL.");
	}
	if (url.username || url.password) {
		return invalidRedirect("Redirect URI must not include a username or password.");
	}
	if (url.hash) {
		return invalidRedirect("Redirect URI must not include a fragment.");
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		return invalidRedirect(
			"Redirect URI must use https, or http on a loopback address (localhost, 127.0.0.1, or [::1]).",
		);
	}
	if (!url.hostname) {
		return invalidRedirect("Redirect URI must be an absolute http or https URL.");
	}
	if (url.port === "0") {
		return invalidRedirect("Redirect URI port is not allowed.");
	}
	return null;
}

function parsedHttpUrl(raw: string): URL | null {
	if (redirectShapeIssue(raw)) return null;
	try {
		return new URL(raw);
	} catch {
		return null;
	}
}

function isLoopbackUrl(url: URL): boolean {
	return isLoopbackHost(hostnameOf(url));
}

/**
 * Canonical form for an allow-list entry.
 * Host case and default ports follow the URL parser. Path and query stay as written.
 * Returns null when the entry is not https, and not loopback http(s).
 */
export function canonicalAllowlistEntry(raw: string): string | null {
	const url = parsedHttpUrl(raw);
	if (!url) return null;
	if (url.protocol !== "https:" && !isLoopbackUrl(url)) return null;
	return url.href;
}

export function redirectAllowlistConfigIssue(raw: string | undefined): string | null {
	if (raw === undefined || raw.trim() === "") return null;
	if (raw.length > ALLOWLIST_MAX_LENGTH) return "MCP_DCR_REDIRECT_ALLOWLIST is too long.";
	for (const part of raw.split(",")) {
		const entry = part.trim();
		if (!entry) continue;
		if (!canonicalAllowlistEntry(entry)) {
			return "MCP_DCR_REDIRECT_ALLOWLIST entries must be exact https callbacks, or http(s) on localhost, 127.0.0.1, or [::1].";
		}
	}
	return null;
}

export function redirectAllowlistFromConfig(raw: string | undefined): string[] {
	if (!raw) return [];
	const out: string[] = [];
	const seen = new Set<string>();
	for (const part of raw.split(",")) {
		const canonical = canonicalAllowlistEntry(part.trim());
		if (!canonical || seen.has(canonical)) continue;
		seen.add(canonical);
		out.push(canonical);
	}
	return out;
}

function allowlistSet(entries: readonly string[]): Set<string> {
	const set = new Set<string>();
	for (const entry of entries) {
		const canonical = canonicalAllowlistEntry(entry);
		if (canonical) set.add(canonical);
	}
	return set;
}

/** Null when the URI is allowed. */
export function validateRedirectUri(
	raw: string,
	allowlist: readonly string[],
): DcrRejection | null {
	const shape = redirectShapeIssue(raw);
	if (shape) return shape;
	const url = new URL(raw);
	if (isLoopbackUrl(url)) return null;
	if (url.protocol === "https:" && allowlistSet(allowlist).has(url.href)) return null;
	if (url.protocol === "https:") {
		return invalidRedirect("Redirect URI is not on the allowed callback list.");
	}
	return invalidRedirect(
		"Redirect URI must use https, or http on a loopback address (localhost, 127.0.0.1, or [::1]).",
	);
}

function parseBoundedInt(raw: string | undefined, min: number, max: number, fallback: number): number {
	if (!raw || !/^\d+$/.test(raw)) return fallback;
	const value = Number(raw);
	if (!Number.isSafeInteger(value) || value < min || value > max) return fallback;
	return value;
}

export function dcrPolicyForConfig(source: {
	MCP_DCR_ENABLED: boolean;
	MCP_DCR_REDIRECT_ALLOWLIST?: string;
	MCP_DCR_RATE_LIMIT_MAX?: string;
	MCP_DCR_RATE_LIMIT_WINDOW_MS?: string;
}): DcrPolicy {
	return {
		enabled: source.MCP_DCR_ENABLED === true,
		redirectAllowlist: redirectAllowlistFromConfig(source.MCP_DCR_REDIRECT_ALLOWLIST),
		rateLimitMax: parseBoundedInt(
			source.MCP_DCR_RATE_LIMIT_MAX,
			1,
			10_000,
			DCR_RATE_LIMIT_MAX_DEFAULT,
		),
		rateLimitWindowMs: parseBoundedInt(
			source.MCP_DCR_RATE_LIMIT_WINDOW_MS,
			1_000,
			86_400_000,
			DCR_RATE_LIMIT_WINDOW_MS_DEFAULT,
		),
	};
}

export function createDcrRateLimiter(max: number, windowMs: number): DcrRateLimiter {
	const limit = max > 0 ? max : 1;
	const window = windowMs > 0 ? windowMs : 1;
	const buckets = new Map<string, Bucket>();

	function sweep(now: number) {
		for (const [key, bucket] of buckets) {
			if (now - bucket.start >= window) buckets.delete(key);
		}
	}

	return {
		reset() {
			buckets.clear();
		},
		take(ip: string, now: number): DcrRateLimitDecision {
			const key = ip.trim().toLowerCase() || "unknown";
			const current = buckets.get(key);
			if (!current || now - current.start >= window) {
				if (!current && buckets.size >= LIMITER_BUCKET_CAP) {
					sweep(now);
				}
				if (!buckets.has(key) && buckets.size >= LIMITER_BUCKET_CAP) {
					return { ok: false, retry_after_seconds: Math.max(1, Math.ceil(window / 1000)) };
				}
				buckets.set(key, { start: now, count: 1 });
				return { ok: true };
			}
			if (current.count >= limit) {
				const retryMs = Math.max(0, window - (now - current.start));
				return { ok: false, retry_after_seconds: Math.max(1, Math.ceil(retryMs / 1000)) };
			}
			current.count += 1;
			return { ok: true };
		},
	};
}

function skipsConsent(record: Record<string, unknown>): boolean {
	if (record.skip_consent === true) return true;
	if (record.consent_required === false) return true;
	if (record.require_consent === false) return true;
	return record.prompt === "none";
}

function reviewMetadata(body: unknown, policy: DcrPolicy): DcrReview {
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return invalidMetadata("Registration request must be a JSON object.");
	}
	const record = body as Record<string, unknown>;
	if (skipsConsent(record)) {
		return invalidMetadata("Consent is required and cannot be skipped.");
	}

	const redirects = record.redirect_uris;
	if (!Array.isArray(redirects) || redirects.length === 0) {
		return invalidRedirect("redirect_uris is required and must list at least one callback.");
	}
	if (redirects.length > MAX_REDIRECTS) {
		return invalidRedirect("redirect_uris lists too many callbacks.");
	}
	const accepted: string[] = [];
	const seen = new Set<string>();
	for (const entry of redirects) {
		if (typeof entry !== "string") {
			return invalidRedirect("Each redirect URI must be a string.");
		}
		const issue = validateRedirectUri(entry, policy.redirectAllowlist);
		if (issue) return issue;
		const canonical = new URL(entry).href;
		if (seen.has(canonical)) continue;
		seen.add(canonical);
		accepted.push(canonical);
	}

	const method = record.code_challenge_method;
	if (method === undefined || method === null || method === "") {
		return invalidMetadata("code_challenge_method is required and must be S256.");
	}
	if (method === "plain") {
		return invalidMetadata("code_challenge_method must be S256. The plain method is not accepted.");
	}
	if (method !== "S256") {
		return invalidMetadata("code_challenge_method must be S256.");
	}

	const authMethod = record.token_endpoint_auth_method;
	if (authMethod === undefined || authMethod === null || authMethod === "") {
		return invalidMetadata("token_endpoint_auth_method is required and must be none.");
	}
	if (authMethod !== "none") {
		return invalidMetadata(
			"token_endpoint_auth_method must be none. Public clients do not use a client secret.",
		);
	}

	return {
		ok: true,
		redirect_uris: accepted,
		token_endpoint_auth_method: "none",
		code_challenge_method: "S256",
		consent_required: true,
	};
}

/**
 * Review one registration body.
 * A disabled policy returns registration_disabled and does not consume the limiter.
 */
/** Registrar bodies that only send org_id + client_name skip RFC 7591 field checks. */
export function registrationHasRfc7591Fields(body: unknown): boolean {
	if (!body || typeof body !== "object" || Array.isArray(body)) return false;
	const record = body as Record<string, unknown>;
	return (
		"redirect_uris" in record ||
		"code_challenge_method" in record ||
		"token_endpoint_auth_method" in record ||
		"skip_consent" in record ||
		"consent_required" in record ||
		"require_consent" in record ||
		"prompt" in record
	);
}

export function reviewDcrRegistration(
	body: unknown,
	policy: DcrPolicy,
	limiter: DcrRateLimiter,
	ip: string,
	now: number,
): DcrReview {
	if (!policy.enabled) {
		return {
			ok: false,
			status: 403,
			error: "registration_disabled",
			error_description: "Dynamic client registration is disabled.",
		};
	}
	const decision = limiter.take(ip, now);
	if (!decision.ok) {
		return {
			ok: false,
			status: 429,
			error: "too_many_requests",
			error_description: "Too many registration attempts from this address. Try again later.",
			retry_after_seconds: decision.retry_after_seconds,
		};
	}
	return reviewMetadata(body, policy);
}

/**
 * RFC 8414 registration_endpoint follows the DCR flag.
 * The input document is not modified. When enabled, the endpoint is the issuer's
 * /oauth/register. An upstream value is not copied through.
 */
export function applyDcrDiscovery(
	document: Record<string, unknown>,
	enabled: boolean,
	issuer: string,
): Record<string, unknown> {
	const next: Record<string, unknown> = { ...document };
	if (!enabled) {
		delete next.registration_endpoint;
		return next;
	}
	const base = issuer.trim().replace(/\/+$/, "");
	if (!base || base.includes("?") || base.includes("#") || base.includes("*")) {
		delete next.registration_endpoint;
		return next;
	}
	next.registration_endpoint = `${base}/oauth/register`;
	return next;
}
