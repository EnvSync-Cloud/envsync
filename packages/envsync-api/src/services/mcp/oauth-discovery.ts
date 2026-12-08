import type { MiddlewareHandler } from "hono";

import infoLogs, { LogTypes } from "@/libs/logger";
import { applyDcrDiscovery } from "@/services/mcp/dcr-policy";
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
	scopes: readonly string[];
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
			scopes: [],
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
): Record<string, unknown> {
	const document: Record<string, unknown> = {
		resource: mcpResourceIdentifier(cfg, resource.path),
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
	const document = applyDcrDiscovery(raw, dcrEnabled, issuer);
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
			const headers = new Headers(c.res.headers);
			headers.set(
				"WWW-Authenticate",
				wwwAuthenticateChallenge(protectedResourceMetadataUrl(cfg, resource.path), resource.scopes),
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
