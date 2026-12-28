import {
	createLocalJWKSet,
	decodeProtectedHeader,
	jwtVerify,
	type JWK,
	type JSONWebKeySet,
	type JWTPayload,
} from "jose";

import infoLogs, { LogTypes } from "@/libs/logger";
import {
	isCimdClientId,
	sanitizeClientUri,
	sanitizeDisplayName,
	sanitizeLogoUri,
	sanitizeOAuthClientId,
} from "@/services/mcp/cimd-metadata";
import {
	discoveryConfigFromEnv,
	mcpResourceAudiences,
	normalizeIssuer,
} from "@/services/mcp/oauth-discovery";
import { config } from "@/utils/env";

/**
 * Local verification of an Atrium access token for the MCP resource.
 *
 * MCP_ATRIUM_ORG_CLAIM (default `org_id`) is the Atrium organization id.
 * The MCP controller maps that id to an EnvSync tenant through atrium_org_link.
 * There is no equality fallback: a claim that is not a linked row is rejected.
 * The presented access token is not sent on the JWKS request.
 *
 * A failed JWKS fetch is remembered for MCP_JWKS_FAILURE_BACKOFF_MS
 * (default 5000). Callers in that window share one in-flight fetch, or
 * fail without sending another request. A cold cache and an unknown kid
 * still fetch when that window is clear.
 */

const ALLOWED_ALGS = [
	"RS256",
	"RS384",
	"RS512",
	"PS256",
	"PS384",
	"PS512",
	"ES256",
	"ES384",
	"ES512",
] as const;
const ALLOWED_ALG_SET = new Set<string>(ALLOWED_ALGS);
const JWKS_TIMEOUT_MS = 2_000;
const JWKS_MAX_BYTES = 1_000_000;
const DEFAULT_COOLDOWN_MS = 30_000;
/** Default for MCP_JWKS_FAILURE_BACKOFF_MS. */
export const DEFAULT_JWKS_FAILURE_BACKOFF_MS = 5_000;
const ORG_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;

type AllowedAlg = (typeof ALLOWED_ALGS)[number];

type Cache = {
	url: string;
	jwks: JSONWebKeySet;
};

type Hooks = {
	now: () => number;
	cooldownMs: number;
	failureBackoffMs: number;
	jwksUrl: string | null;
};

type JwksFailure = {
	url: string;
	failedAt: number;
};

export type AtriumMcpAccessToken =
	| {
			ok: true;
			orgId: string;
			sub: string;
			/** OAuth client id from `client_id`, or `azp` when `client_id` is absent. */
			oauthClientId: string | null;
			/** `client_name` claim when the token carries one. Otherwise null. */
			oauthClientName: string | null;
			/** HTTPS `logo_uri` claim after sanitization. Otherwise null. */
			oauthClientLogoUri: string | null;
			/** HTTPS `client_uri` claim after sanitization. Otherwise null. */
			oauthClientUri: string | null;
			/** True when `oauthClientId` is an HTTPS CIMD document URL. */
			isCimd: boolean;
			/**
			 * Public scopes from the `scope` claim. Atrium sends one space-separated
			 * string. A missing claim is an empty list and still verifies.
			 * `token_vault` is present only when that optional consent was granted.
			 * A claim that is present but not a usable string is `null`: it verifies
			 * but is never read as an empty list.
			 */
			scopes: string[] | null;
	  }
	| { ok: false };

function configuredFailureBackoffMs(): number {
	const raw = config.MCP_JWKS_FAILURE_BACKOFF_MS.trim();
	if (!/^\d{1,7}$/.test(raw)) return DEFAULT_JWKS_FAILURE_BACKOFF_MS;
	return Number(raw);
}

const defaultHooks = (): Hooks => ({
	now: () => Date.now(),
	cooldownMs: DEFAULT_COOLDOWN_MS,
	failureBackoffMs: configuredFailureBackoffMs(),
	jwksUrl: null,
});

let hooks: Hooks = defaultHooks();
let cache: Cache | null = null;
let inflight: Promise<JSONWebKeySet> | null = null;
/** Last failed JWKS fetch. Further fetches for that URL wait until the backoff ends. */
let jwksFailure: JwksFailure | null = null;
/**
 * When an unknown kid last completed a JWKS fetch that still did not contain it.
 * Repeated misses inside the cooldown do not start another fetch.
 * A failed fetch does not start this cooldown.
 */
let lastUnknownKidFetchAt: number | null = null;

export function resetAtriumMcpAccessTokenForTests() {
	hooks = defaultHooks();
	cache = null;
	inflight = null;
	jwksFailure = null;
	lastUnknownKidFetchAt = null;
}

export function setAtriumMcpAccessTokenForTests(next: Partial<Hooks>) {
	hooks = { ...hooks, ...next };
}

export function isCompactJwt(token: string): boolean {
	const parts = token.split(".");
	if (parts.length !== 3 || !parts[0] || !parts[1]) return false;
	if (!/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1])) return false;
	if (parts[2] && !/^[A-Za-z0-9_-]+$/.test(parts[2])) return false;
	try {
		const header = JSON.parse(Buffer.from(parts[0], "base64url").toString()) as { alg?: unknown };
		return typeof header.alg === "string" && header.alg.length > 0;
	} catch {
		return false;
	}
}

export function atriumMcpIssuer(): string {
	return normalizeIssuer(config.ATRIUM_ISSUER);
}

/** Canonical MCP resource, then the `/mcp` alias when the canonical path is `/`. */
export function atriumMcpAudiences(): string[] {
	return mcpResourceAudiences(discoveryConfigFromEnv());
}

export function atriumMcpAudience(): string {
	return atriumMcpAudiences()[0] ?? "";
}

export function atriumMcpJwksUrl(): string {
	if (hooks.jwksUrl) return hooks.jwksUrl;
	const internal = new URL(config.ATRIUM_INTERNAL_URL);
	if (
		(internal.protocol !== "http:" && internal.protocol !== "https:") ||
		internal.username ||
		internal.password
	) {
		throw new Error("ATRIUM_INTERNAL_URL is invalid");
	}
	return `${internal.origin}/oidc/jwks`;
}

function orgClaimName(): string {
	const name = config.MCP_ATRIUM_ORG_CLAIM.trim();
	if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(name)) return "org_id";
	if (name === "__proto__" || name === "prototype" || name === "constructor") return "org_id";
	return name;
}

function isAsymmetricJwk(value: unknown): value is JWK {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const key = value as JWK;
	if (key.kty !== "RSA" && key.kty !== "EC") return false;
	if (typeof key.alg === "string" && !ALLOWED_ALG_SET.has(key.alg)) return false;
	return true;
}

function hasKid(jwks: JSONWebKeySet, kid: string): boolean {
	return (jwks.keys ?? []).some(key => key.kid === kid);
}

function jwksFailureActive(url: string): boolean {
	if (!jwksFailure || jwksFailure.url !== url) return false;
	return hooks.now() - jwksFailure.failedAt < hooks.failureBackoffMs;
}

async function fetchJwks(url: string): Promise<JSONWebKeySet> {
	// No Authorization header. The MCP access token must not leave this process.
	let response: Response;
	try {
		response = await fetch(url, {
			method: "GET",
			redirect: "error",
			cache: "no-store",
			headers: { accept: "application/json" },
			signal: AbortSignal.timeout(JWKS_TIMEOUT_MS),
		});
	} catch {
		infoLogs("Atrium JWKS request failed", LogTypes.ERROR, "McpAtriumToken");
		throw new Error("JWKS request failed");
	}
	if (!response.ok) {
		infoLogs(
			`Atrium JWKS request failed: HTTP ${response.status}`,
			LogTypes.ERROR,
			"McpAtriumToken",
		);
		throw new Error("JWKS request failed");
	}
	const text = await response.text();
	if (text.length === 0 || text.length > JWKS_MAX_BYTES) {
		throw new Error("JWKS document is empty or too large");
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text) as unknown;
	} catch {
		throw new Error("JWKS document is invalid");
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error("JWKS document is invalid");
	}
	const keys = (parsed as { keys?: unknown }).keys;
	if (!Array.isArray(keys)) throw new Error("JWKS document is invalid");
	return { keys: keys.filter(isAsymmetricJwk) };
}

async function loadJwks(url: string): Promise<JSONWebKeySet> {
	if (inflight) return inflight;
	if (jwksFailureActive(url)) throw new Error("JWKS fetch is backing off");
	const pending = fetchJwks(url)
		.then(jwks => {
			cache = { url, jwks };
			jwksFailure = null;
			return jwks;
		})
		.catch(error => {
			jwksFailure = { url, failedAt: hooks.now() };
			throw error;
		})
		.finally(() => {
			if (inflight === pending) inflight = null;
		});
	inflight = pending;
	return pending;
}

function readSingleOrg(payload: JWTPayload): string | null {
	const value = (payload as Record<string, unknown>)[orgClaimName()];
	if (typeof value === "string") {
		const orgId = value.trim();
		return ORG_ID_PATTERN.test(orgId) ? orgId : null;
	}
	if (Array.isArray(value) && value.length === 1 && typeof value[0] === "string") {
		const orgId = value[0].trim();
		return ORG_ID_PATTERN.test(orgId) ? orgId : null;
	}
	return null;
}

function allowedHeaderAlg(alg: unknown): alg is AllowedAlg {
	return typeof alg === "string" && ALLOWED_ALG_SET.has(alg);
}

/** RFC 9068 access-token types. Comparison is case-insensitive. */
function allowedAccessTokenTyp(typ: unknown): boolean {
	if (typeof typ !== "string") return false;
	const value = typ.trim().toLowerCase();
	return value === "at+jwt" || value === "application/at+jwt";
}

/** Prefer `client_id`. Use `azp` only when `client_id` is absent or blank. */
function readOAuthClientId(payload: JWTPayload): string | null {
	const record = payload as Record<string, unknown>;
	if (
		"client_id" in record &&
		typeof record.client_id === "string" &&
		record.client_id.trim() !== ""
	) {
		return sanitizeOAuthClientId(record.client_id);
	}
	return sanitizeOAuthClientId(record.azp);
}

function readOAuthClientName(payload: JWTPayload): string | null {
	return sanitizeDisplayName((payload as Record<string, unknown>).client_name);
}

function readOAuthClientLogoUri(payload: JWTPayload): string | null {
	return sanitizeLogoUri((payload as Record<string, unknown>).logo_uri);
}

function readOAuthClientUri(payload: JWTPayload): string | null {
	return sanitizeClientUri((payload as Record<string, unknown>).client_uri);
}

const SCOPE_NAME = /^[A-Za-z0-9_.:-]{1,128}$/;

/** Space-separated public scopes. A claim that is present but not a usable
 * string is `null`: it denies every tool and is never read as an empty list.
 * A missing claim is the empty list. Unknown shapes inside a string claim
 * contribute nothing. */
export function readScopes(payload: JWTPayload): string[] | null {
	const value = (payload as Record<string, unknown>).scope;
	if (value === undefined || value === null) return [];
	if (typeof value !== "string") return null;
	const out: string[] = [];
	const seen = new Set<string>();
	for (const part of value.split(/[ \t]+/)) {
		if (part === "scope_consent" || !SCOPE_NAME.test(part) || seen.has(part)) continue;
		seen.add(part);
		out.push(part);
	}
	return out;
}

export async function verifyAtriumMcpAccessToken(token: string): Promise<AtriumMcpAccessToken> {
	try {
		const header = decodeProtectedHeader(token);
		if (!allowedAccessTokenTyp(header.typ)) return { ok: false };
		if (!allowedHeaderAlg(header.alg)) return { ok: false };
		const kid = typeof header.kid === "string" ? header.kid : "";
		const url = atriumMcpJwksUrl();
		let jwks: JSONWebKeySet;
		if (!cache || cache.url !== url) {
			jwks = await loadJwks(url);
		} else {
			jwks = cache.jwks;
		}
		if (kid && !hasKid(jwks, kid)) {
			const now = hooks.now();
			const coolingDown =
				lastUnknownKidFetchAt !== null && now - lastUnknownKidFetchAt < hooks.cooldownMs;
			// Share a fetch that is already running. The cooldown starts only after
			// a completed miss, so a cold cache and the first unknown kid still fetch.
			if (coolingDown && !inflight) return { ok: false };
			jwks = await loadJwks(url);
			if (!hasKid(jwks, kid)) {
				lastUnknownKidFetchAt = now;
				return { ok: false };
			}
		}
		if (!jwks.keys || jwks.keys.length === 0) return { ok: false };

		const { payload } = await jwtVerify(token, createLocalJWKSet(jwks), {
			issuer: atriumMcpIssuer(),
			audience: atriumMcpAudiences(),
			algorithms: [header.alg],
			clockTolerance: 0,
			currentDate: new Date(hooks.now()),
		});
		const orgId = readSingleOrg(payload);
		const sub = typeof payload.sub === "string" ? payload.sub.trim() : "";
		if (!orgId || !sub) return { ok: false };
		const oauthClientId = readOAuthClientId(payload);
		return {
			ok: true,
			orgId,
			sub,
			oauthClientId,
			oauthClientName: readOAuthClientName(payload),
			oauthClientLogoUri: readOAuthClientLogoUri(payload),
			oauthClientUri: readOAuthClientUri(payload),
			isCimd: oauthClientId ? isCimdClientId(oauthClientId) : false,
			scopes: readScopes(payload),
		};
	} catch {
		return { ok: false };
	}
}

function orgCandidate(value: unknown): string {
	if (typeof value !== "string") return "";
	return value.trim();
}

/** True when the request names an org other than the one bound to the token. */
export function requestTargetsOtherOrg(
	boundOrgId: string,
	orgHeader: string | undefined,
	body: Record<string, unknown>,
): boolean {
	const requested: string[] = [];
	if (orgHeader !== undefined) requested.push(orgCandidate(orgHeader));
	if ("org_id" in body) requested.push(orgCandidate(body.org_id));
	const params = body.params;
	if (params && typeof params === "object" && !Array.isArray(params)) {
		const record = params as Record<string, unknown>;
		if ("org_id" in record) requested.push(orgCandidate(record.org_id));
		const args = record.arguments;
		if (args && typeof args === "object" && !Array.isArray(args) && "org_id" in args) {
			requested.push(orgCandidate((args as Record<string, unknown>).org_id));
		}
	}
	return requested.some(orgId => orgId !== boundOrgId);
}
