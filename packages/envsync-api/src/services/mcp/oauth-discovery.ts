import type { Context, MiddlewareHandler } from "hono";

import infoLogs, { LogTypes } from "@/libs/logger";
import { TOKEN_VAULT_SCOPE_DENIED_MESSAGE } from "@/services/token-vault.contract";
import { applyDcrDiscovery } from "@/services/mcp/dcr-policy";
import { MCP_OAUTH_SCOPES } from "@/services/mcp/mcp-scopes";
import { config } from "@/utils/env";

/**
 * OAuth scope hint for the Token Vault MCP resource.
 * Atrium consent for this scope is separate from discovery.
 */
export const TOKEN_VAULT_MCP_SCOPE = "token_vault";

const DEFAULT_MCP_PATH = "/api/mcp";
const DEFAULT_TOKEN_VAULT_PATH = "/api/token_vault/mcp";
const METADATA_TIMEOUT_MS = 2_000;
const METADATA_MAX_BYTES = 1_000_000;
const CACHE_TTL_MS = 60_000;

export class DiscoveryConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "DiscoveryConfigError";
	}
}

export type DiscoveryKind = "oauth" | "oidc";

export type McpResourceId = "mcp" | "token_vault";

/** Values discovery reads. Passed in so tests can supply a base URL without a fixed host. */
export type McpDiscoveryConfig = {
	publicBaseUrl?: string;
	apiUrl?: string;
	port: string;
	issuer: string;
	atriumInternalUrl: string;
	mcpPath?: string;
	tokenVaultPath?: string;
	/** When true, metadata includes registration_endpoint. Omitted means off. */
	dcrEnabled?: boolean;
};

export type McpResource = {
	id: McpResourceId;
	path: string;
	name: string;
	/** Advertised on the protected-resource document as scopes_supported. */
	scopes: readonly string[];
	/**
	 * Scopes a client must present. The 401 challenge uses this list.
	 * Omit it to reuse `scopes`. An empty list omits the scope parameter.
	 * token_vault is optional on the main server, so that resource advertises
	 * it without requiring it for ordinary MCP access.
	 */
	requiredScopes?: readonly string[];
};

type CacheEntry = {
	key: string;
	expiresAt: number;
	document: Record<string, unknown>;
};

let metadataCache: CacheEntry | null = null;

export function clearOAuthDiscoveryCache() {
	metadataCache = null;
}

export function discoveryConfigFromEnv(): McpDiscoveryConfig {
	return {
		publicBaseUrl: config.MCP_PUBLIC_BASE_URL,
		apiUrl: config.API_URL,
		port: config.PORT,
		issuer: config.ATRIUM_ISSUER,
		atriumInternalUrl: config.ATRIUM_INTERNAL_URL,
		mcpPath: config.MCP_RESOURCE_PATH,
		tokenVaultPath: config.MCP_TOKEN_VAULT_RESOURCE_PATH,
		dcrEnabled: config.MCP_DCR_ENABLED === true,
	};
}

/** Issuer or resource base with no trailing slash, query, or userinfo. */
export function normalizeIssuer(value: string): string {
	const url = new URL(value.trim());
	if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
		throw new DiscoveryConfigError("issuer URL is invalid");
	}
	url.hash = "";
	url.search = "";
	const path = url.pathname.replace(/\/+$/, "");
	if (!path || path === "/") return url.origin;
	return `${url.origin}${path}`;
}

export function normalizeResourcePath(value: string): string {
	const trimmed = value.trim();
	if (!trimmed || trimmed === "/") return "/";
	let path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
	path = path.replace(/\/+$/, "");
	if (!path || path === "/") return "/";
	if (
		path.includes("..") ||
		path.includes("//") ||
		path.includes("?") ||
		path.includes("#") ||
		path.includes("\\") ||
		!/^\/[A-Za-z0-9._~/-]+$/.test(path)
	) {
		throw new DiscoveryConfigError("MCP resource path is invalid");
	}
	return path;
}

/** Origin only. A path on the base URL is not part of the resource identifier. */
export function mcpPublicOrigin(cfg: McpDiscoveryConfig): string {
	const raw = cfg.publicBaseUrl?.trim() || cfg.apiUrl?.trim() || `http://localhost:${cfg.port}`;
	const url = new URL(raw);
	if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
		throw new DiscoveryConfigError("MCP public base URL is invalid");
	}
	return url.origin;
}

export function mcpResources(cfg: McpDiscoveryConfig): McpResource[] {
	return [
		{
			id: "mcp",
			path: normalizeResourcePath(cfg.mcpPath?.trim() || DEFAULT_MCP_PATH),
			name: "EnvSync MCP",
			scopes: [TOKEN_VAULT_MCP_SCOPE, ...MCP_OAUTH_SCOPES],
			requiredScopes: [],
		},
		{
			id: "token_vault",
			path: normalizeResourcePath(cfg.tokenVaultPath?.trim() || DEFAULT_TOKEN_VAULT_PATH),
			name: "EnvSync Token Vault",
			scopes: [TOKEN_VAULT_MCP_SCOPE],
		},
	];
}

export function resourceById(cfg: McpDiscoveryConfig, id: McpResourceId): McpResource {
	const resource = mcpResources(cfg).find(item => item.id === id);
	if (!resource) throw new DiscoveryConfigError("MCP resource is not configured");
	return resource;
}

export function resourceForPath(cfg: McpDiscoveryConfig, requestPath: string): McpResource | null {
	const normalized = normalizeResourcePath(requestPath);
	return mcpResources(cfg).find(resource => resource.path === normalized) ?? null;
}

/**
 * Protected-resource document for a request path.
 * When the canonical MCP resource is `/`, `/mcp` is the same server with its
 * own resource identifier so a client configured at that URL can match it.
 */
export function protectedResourceForRequestPath(
	cfg: McpDiscoveryConfig,
	requestPath: string,
): Record<string, unknown> | null {
	const normalized = normalizeResourcePath(requestPath);
	const exact = resourceForPath(cfg, normalized);
	if (exact) return protectedResourceDocument(cfg, exact);
	const main = resourceById(cfg, "mcp");
	if (main.path === "/" && normalized === "/mcp") {
		return protectedResourceDocument(cfg, main, "/mcp");
	}
	return null;
}

/**
 * Resource path placed in a 401 or insufficient_scope challenge.
 * `/mcp` uses the alias document only while the canonical resource is `/`.
 */
export function challengeResourcePath(
	cfg: McpDiscoveryConfig,
	id: McpResourceId,
	requestPath: string,
): string {
	const resource = resourceById(cfg, id);
	const normalized = normalizeResourcePath(requestPath);
	if (id === "mcp" && resource.path === "/" && normalized === "/mcp") return "/mcp";
	return resource.path;
}

/** Audiences accepted for the main MCP resource, including the `/mcp` alias. */
export function mcpResourceAudiences(cfg: McpDiscoveryConfig): string[] {
	const main = resourceById(cfg, "mcp");
	const audiences = [mcpResourceIdentifier(cfg, main.path)];
	if (main.path === "/") audiences.push(mcpResourceIdentifier(cfg, "/mcp"));
	return audiences;
}

export function mcpResourceIdentifier(cfg: McpDiscoveryConfig, resourcePath: string): string {
	const origin = mcpPublicOrigin(cfg);
	const path = normalizeResourcePath(resourcePath);
	if (path === "/") return origin;
	return `${origin}${path}`;
}

/** RFC 9728 inserts /.well-known/oauth-protected-resource between the host and the resource path. */
export function protectedResourceMetadataUrl(
	cfg: McpDiscoveryConfig,
	resourcePath: string,
): string {
	const origin = mcpPublicOrigin(cfg);
	const path = normalizeResourcePath(resourcePath);
	if (path === "/") return `${origin}/.well-known/oauth-protected-resource`;
	return `${origin}/.well-known/oauth-protected-resource${path}`;
}

export function protectedResourceDocument(
	cfg: McpDiscoveryConfig,
	resource: McpResource,
	identifierPath = resource.path,
): Record<string, unknown> {
	const document: Record<string, unknown> = {
		resource: mcpResourceIdentifier(cfg, identifierPath),
		authorization_servers: [normalizeIssuer(cfg.issuer)],
		bearer_methods_supported: ["header"],
		resource_name: resource.name,
	};
	if (resource.scopes.length > 0) {
		document.scopes_supported = [...resource.scopes];
	}
	return document;
}

function quoteAuthParam(value: string): string {
	return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function wwwAuthenticateChallenge(metadataUrl: string, scopes: readonly string[]): string {
	const params = [`resource_metadata=${quoteAuthParam(metadataUrl)}`];
	if (scopes.length > 0) {
		params.push(`scope=${quoteAuthParam(scopes.join(" "))}`);
	}
	return `Bearer ${params.join(", ")}`;
}

/** Scopes placed on a 401 challenge. Optional scopes stay in scopes_supported only. */
export function challengeScopes(resource: McpResource): readonly string[] {
	return resource.requiredScopes ?? resource.scopes;
}

/**
 * Streamable HTTP is the only MCP transport this process serves.
 * Insufficient Token Vault scope is HTTP 403 with an RFC 6750 challenge.
 * There is no stdio transport, so this denial is not a JSON-RPC error.
 * Browser responses still expose WWW-Authenticate through the MCP CORS middleware.
 */
export function insufficientTokenVaultScopeChallenge(metadataUrl: string): string {
	return `Bearer error="insufficient_scope", scope=${quoteAuthParam(TOKEN_VAULT_MCP_SCOPE)}, resource_metadata=${quoteAuthParam(metadataUrl)}`;
}

export function tokenVaultScopeDenied(c: Context, resourceId: McpResourceId) {
	let challenge = `Bearer error="insufficient_scope", scope=${quoteAuthParam(TOKEN_VAULT_MCP_SCOPE)}`;
	try {
		const cfg = discoveryConfigFromEnv();
		const identifierPath = challengeResourcePath(cfg, resourceId, c.req.path);
		challenge = insufficientTokenVaultScopeChallenge(
			protectedResourceMetadataUrl(cfg, identifierPath),
		);
	} catch {
		// A discovery config problem still returns the scope error.
	}
	c.header("WWW-Authenticate", challenge);
	return c.json(
		{
			error: TOKEN_VAULT_SCOPE_DENIED_MESSAGE,
			code: "TOKEN_VAULT_SCOPE_REQUIRED",
		},
		403,
	);
}

/**
 * EnvSync serves the authorization-server document it fetched from Atrium,
 * or the fallback when that fetch fails. token_vault is added when missing
 * so this copy matches the protected-resource metadata. Atrium's own issuer
 * document lists it when the rendered config includes the scope.
 */
export function advertiseTokenVaultScope(document: Record<string, unknown>): Record<string, unknown> {
	const current = document.scopes_supported;
	const names = Array.isArray(current)
		? current.filter((item): item is string => typeof item === "string")
		: [];
	const extra = [TOKEN_VAULT_MCP_SCOPE, ...MCP_OAUTH_SCOPES].filter(scope => !names.includes(scope));
	if (extra.length === 0) return document;
	return { ...document, scopes_supported: [...names, ...extra] };
}

/**
 * OIDC Discovery appends /.well-known/openid-configuration (same rule as helpers/oidc.ts).
 * RFC 8414 inserts /.well-known/oauth-authorization-server before an issuer path.
 * Atrium's issuer is the site root, so both documents live on that origin.
 */
export function metadataPath(kind: DiscoveryKind, issuer: string): string {
	const url = new URL(normalizeIssuer(issuer));
	const suffix = url.pathname === "/" ? "" : url.pathname;
	if (kind === "oidc") return `${suffix}/.well-known/openid-configuration`;
	return `/.well-known/oauth-authorization-server${suffix}`;
}

/** Fetch Atrium on the internal origin. The well-known path still follows the issuer. */
export function atriumMetadataUrl(kind: DiscoveryKind, cfg: McpDiscoveryConfig): string {
	const internal = new URL(cfg.atriumInternalUrl);
	if (
		(internal.protocol !== "http:" && internal.protocol !== "https:") ||
		internal.username ||
		internal.password
	) {
		throw new DiscoveryConfigError("ATRIUM_INTERNAL_URL is invalid");
	}
	return `${internal.origin}${metadataPath(kind, cfg.issuer)}`;
}

/**
 * Fields EnvSync already calls on Atrium.
 * registration_endpoint is added later, and only while DCR is enabled.
 */
export function fallbackAuthorizationServerMetadata(issuer: string): Record<string, unknown> {
	const base = normalizeIssuer(issuer);
	return {
		issuer: base,
		authorization_endpoint: `${base}/oauth/authorize`,
		token_endpoint: `${base}/oauth/token`,
		jwks_uri: `${base}/oidc/jwks`,
		revocation_endpoint: `${base}/oauth/revoke`,
		end_session_endpoint: `${base}/oauth/logout`,
		response_types_supported: ["code"],
		grant_types_supported: ["authorization_code", "refresh_token", "client_credentials"],
		code_challenge_methods_supported: ["S256"],
	};
}

function issuerMatches(documentIssuer: unknown, expected: string): boolean {
	if (typeof documentIssuer !== "string" || documentIssuer.trim() === "") return false;
	try {
		return normalizeIssuer(documentIssuer) === normalizeIssuer(expected);
	} catch {
		return false;
	}
}

async function fetchAtriumMetadata(
	kind: DiscoveryKind,
	cfg: McpDiscoveryConfig,
	fetchImpl: typeof fetch,
): Promise<Record<string, unknown> | null> {
	const url = atriumMetadataUrl(kind, cfg);
	let response: Response;
	try {
		response = await fetchImpl(url, {
			method: "GET",
			redirect: "error",
			cache: "no-store",
			headers: { accept: "application/json" },
			signal: AbortSignal.timeout(METADATA_TIMEOUT_MS),
		});
	} catch (err) {
		infoLogs(
			`Atrium ${kind} metadata request failed: ${err instanceof Error ? err.message : "request failed"}`,
			LogTypes.ERROR,
			"OAuthDiscovery",
		);
		return null;
	}
	if (!response.ok) {
		infoLogs(
			`Atrium ${kind} metadata request failed: HTTP ${response.status}`,
			LogTypes.ERROR,
			"OAuthDiscovery",
		);
		return null;
	}

	let text: string;
	try {
		text = await response.text();
	} catch {
		return null;
	}
	if (text.length === 0 || text.length > METADATA_MAX_BYTES) return null;

	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return null;
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
	const document = parsed as Record<string, unknown>;
	if (!issuerMatches(document.issuer, cfg.issuer)) {
		infoLogs(
			"Atrium metadata issuer does not match ATRIUM_ISSUER",
			LogTypes.ERROR,
			"OAuthDiscovery",
		);
		return null;
	}
	return document;
}

export async function loadAuthorizationServerMetadata(
	kind: DiscoveryKind,
	cfg: McpDiscoveryConfig = discoveryConfigFromEnv(),
	fetchImpl: typeof fetch = fetch,
): Promise<Record<string, unknown>> {
	const issuer = normalizeIssuer(cfg.issuer);
	const dcrEnabled = cfg.dcrEnabled === true;
	const key = `${kind}|${cfg.atriumInternalUrl}|${issuer}|dcr=${dcrEnabled ? "1" : "0"}`;
	const now = Date.now();
	if (metadataCache && metadataCache.key === key && metadataCache.expiresAt > now) {
		return metadataCache.document;
	}
	const proxied = await fetchAtriumMetadata(kind, cfg, fetchImpl);
	const raw = proxied ?? fallbackAuthorizationServerMetadata(issuer);
	const document = advertiseTokenVaultScope(applyDcrDiscovery(raw, dcrEnabled, issuer));
	metadataCache = { key, expiresAt: now + CACHE_TTL_MS, document };
	return document;
}

/** Adds the RFC 9728 challenge without changing the 401 status or body. */
export function mcpUnauthorizedChallenge(id: McpResourceId): MiddlewareHandler {
	return async (c, next) => {
		await next();
		if (c.res.status !== 401) return;
		try {
			const cfg = discoveryConfigFromEnv();
			const resource = resourceById(cfg, id);
			const identifierPath = challengeResourcePath(cfg, id, c.req.path);
			const headers = new Headers(c.res.headers);
			headers.set(
				"WWW-Authenticate",
				wwwAuthenticateChallenge(
					protectedResourceMetadataUrl(cfg, identifierPath),
					challengeScopes(resource),
				),
			);
			c.res = new Response(c.res.body, {
				status: c.res.status,
				statusText: c.res.statusText,
				headers,
			});
		} catch {
			// Discovery config problems must leave the existing 401 unchanged.
		}
	};
}
