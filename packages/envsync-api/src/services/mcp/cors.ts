import type { MiddlewareHandler } from "hono";

import { config } from "@/utils/env";

/**
 * Browser Origin allowlist for MCP.
 *
 * The MCP host checks every non-discovery request. The API process uses the
 * same rules on `/api/mcp` and `/api/token_vault/mcp` only.
 *
 * A missing Origin is not a browser call, so it skips this check.
 * `*` is never accepted: MCP responses echo one allowed origin.
 * MCP_ALLOWED_ORIGINS adds origins to the loopback and MCP Inspector defaults.
 * An empty value keeps those defaults.
 */

/** Current MCP Inspector default. HOST is 127.0.0.1 and CLIENT_PORT is 6274. */
export const MCP_INSPECTOR_DEFAULT_ORIGIN = "http://127.0.0.1:6274";

/** Quick-start UI origin still published as http://localhost:6274. */
export const MCP_INSPECTOR_LOCALHOST_ORIGIN = "http://localhost:6274";

export const DEFAULT_MCP_ALLOWED_ORIGIN_ENTRIES = [
	"http://localhost:*",
	"https://localhost:*",
	"http://127.0.0.1:*",
	"https://127.0.0.1:*",
	"http://[::1]:*",
	"https://[::1]:*",
	MCP_INSPECTOR_DEFAULT_ORIGIN,
	MCP_INSPECTOR_LOCALHOST_ORIGIN,
] as const;

export const MCP_CORS_ALLOW_METHODS = "GET, POST, DELETE, OPTIONS";
export const MCP_CORS_ALLOW_HEADERS =
	"Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID";
export const MCP_CORS_EXPOSE_HEADERS = "WWW-Authenticate, Mcp-Session-Id";
export const MCP_CORS_MAX_AGE = "7200";
export const DISCOVERY_CORS_ALLOW_METHODS = "GET, OPTIONS";

const LOOPBACK_PORT = /^(https?):\/\/(\[::1\]|localhost|127\.0\.0\.1):\*$/i;
const DISCOVERY_PREFIXES = [
	"/.well-known/oauth-protected-resource",
	"/.well-known/oauth-authorization-server",
	"/.well-known/openid-configuration",
];
const MCP_ENDPOINT_PATHS = new Set(["/", "/mcp", "/token_vault", "/token_vault/mcp"]);
const API_MCP_ALIAS_PATHS = new Set(["/api/mcp", "/api/token_vault/mcp"]);

export type McpCorsSurface = "host" | "api";

type OriginRule =
	| { kind: "exact"; origin: string }
	| { kind: "loopback"; protocol: "http:" | "https:"; hostname: "localhost" | "127.0.0.1" | "::1" };

export function normalizeMcpPath(path: string): string {
	return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

/** Built-in loopback and Inspector origins, plus any configured entries. `*` is ignored later. */
export function mcpAllowedOriginEntries(allowlist?: string): readonly string[] {
	const configured = (allowlist ?? "")
		.split(",")
		.map(entry => entry.trim())
		.filter(Boolean);
	if (configured.length === 0) return DEFAULT_MCP_ALLOWED_ORIGIN_ENTRIES;
	const merged: string[] = [...DEFAULT_MCP_ALLOWED_ORIGIN_ENTRIES];
	const seen = new Set<string>(merged);
	for (const entry of configured) {
		if (seen.has(entry)) continue;
		seen.add(entry);
		merged.push(entry);
	}
	return merged;
}

function parseOriginRule(entry: string): OriginRule | null {
	if (entry.length > 256 || entry === "*") return null;
	const wildcard = LOOPBACK_PORT.exec(entry);
	if (wildcard) {
		const protocol = wildcard[1].toLowerCase() === "https" ? "https:" : "http:";
		const token = wildcard[2].toLowerCase();
		const hostname = token === "[::1]" ? "::1" : token === "127.0.0.1" ? "127.0.0.1" : "localhost";
		return { kind: "loopback", protocol, hostname };
	}
	if (entry.includes("*")) return null;
	let url: URL;
	try {
		url = new URL(entry);
	} catch {
		return null;
	}
	if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password)
		return null;
	if (url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) return null;
	return { kind: "exact", origin: url.origin };
}

function rulesFor(allowlist?: string): OriginRule[] {
	const rules: OriginRule[] = [];
	for (const entry of mcpAllowedOriginEntries(allowlist)) {
		const rule = parseOriginRule(entry);
		if (rule) rules.push(rule);
	}
	return rules;
}

/** True when the header is one concrete allowed origin. Missing and `*` are not allowed. */
export function isAllowedMcpOrigin(origin: string | undefined | null, allowlist?: string): boolean {
	if (!origin || origin.length > 256) return false;
	let url: URL;
	try {
		url = new URL(origin);
	} catch {
		return false;
	}
	if (origin !== url.origin || url.username || url.password) return false;
	// Bun keeps brackets on IPv6 hostnames. Node does not.
	const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
	for (const rule of rulesFor(allowlist)) {
		if (rule.kind === "exact") {
			if (rule.origin === url.origin) return true;
			continue;
		}
		if (url.protocol === rule.protocol && hostname === rule.hostname) return true;
	}
	return false;
}

export function isMcpDiscoveryPath(path: string): boolean {
	return DISCOVERY_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
}

export function isMcpEndpointPath(path: string): boolean {
	return MCP_ENDPOINT_PATHS.has(normalizeMcpPath(path));
}

export function isApiMcpAliasPath(path: string): boolean {
	return API_MCP_ALIAS_PATHS.has(normalizeMcpPath(path));
}

function appendVaryOrigin(headers: Headers) {
	const current = headers.get("Vary");
	if (!current) {
		headers.set("Vary", "Origin");
		return;
	}
	const names = current.split(",").map(part => part.trim().toLowerCase());
	if (!names.includes("origin")) headers.set("Vary", `${current}, Origin`);
}

function stripAccessControlHeaders(headers: Headers) {
	const names: string[] = [];
	headers.forEach((_value, key) => {
		if (key.toLowerCase().startsWith("access-control-")) names.push(key);
	});
	for (const name of names) headers.delete(name);
}

function stripVaryToken(headers: Headers, token: string) {
	const current = headers.get("Vary");
	if (!current) return;
	const parts = current
		.split(",")
		.map(part => part.trim())
		.filter(part => part.length > 0 && part.toLowerCase() !== token.toLowerCase());
	if (parts.length === 0) headers.delete("Vary");
	else headers.set("Vary", parts.join(", "));
}

function applyMcpCors(headers: Headers, origin: string) {
	headers.set("Access-Control-Allow-Origin", origin);
	headers.set("Access-Control-Expose-Headers", MCP_CORS_EXPOSE_HEADERS);
	headers.delete("Access-Control-Allow-Credentials");
	headers.delete("Access-Control-Allow-Methods");
	headers.delete("Access-Control-Allow-Headers");
	headers.delete("Access-Control-Max-Age");
	appendVaryOrigin(headers);
}

function applyDiscoveryCors(headers: Headers) {
	stripAccessControlHeaders(headers);
	stripVaryToken(headers, "origin");
	headers.set("Access-Control-Allow-Origin", "*");
}

/**
 * Origin check and CORS for the MCP host and the API MCP aliases.
 * Discovery documents are public GET/OPTIONS responses with `Access-Control-Allow-Origin: *`.
 * MCP endpoints echo an allowlisted origin and never `*`.
 * On the API surface, only `/api/mcp` and `/api/token_vault/mcp` are checked.
 */
export function mcpOriginMiddleware(surface: McpCorsSurface = "host"): MiddlewareHandler {
	return async (c, next) => {
		const path = c.req.path;
		const method = c.req.method;
		const origin = c.req.header("Origin");
		const endpoint = surface === "api" ? isApiMcpAliasPath(path) : isMcpEndpointPath(path);

		if (isMcpDiscoveryPath(path) && (method === "GET" || method === "OPTIONS")) {
			if (method === "OPTIONS") {
				return c.newResponse(null, 204, {
					"Access-Control-Allow-Origin": "*",
					"Access-Control-Allow-Methods": DISCOVERY_CORS_ALLOW_METHODS,
					"Access-Control-Max-Age": MCP_CORS_MAX_AGE,
				});
			}
			await next();
			applyDiscoveryCors(c.res.headers);
			return;
		}

		if (surface === "api" && !endpoint) {
			await next();
			return;
		}

		if (!origin) {
			await next();
			// The API app's global CORS middleware attaches credential headers.
			// A request with no Origin is not a browser MCP call, so those headers stay off.
			if (surface === "api") {
				stripAccessControlHeaders(c.res.headers);
				stripVaryToken(c.res.headers, "origin");
			}
			return;
		}

		if (!isAllowedMcpOrigin(origin, config.MCP_ALLOWED_ORIGINS)) {
			return c.json({ error: "Origin is not allowed", code: "MCP_ORIGIN_FORBIDDEN" }, 403);
		}

		if (!endpoint) {
			await next();
			return;
		}

		if (method === "OPTIONS") {
			return c.newResponse(null, 204, {
				"Access-Control-Allow-Origin": origin,
				"Access-Control-Allow-Methods": MCP_CORS_ALLOW_METHODS,
				"Access-Control-Allow-Headers": MCP_CORS_ALLOW_HEADERS,
				"Access-Control-Expose-Headers": MCP_CORS_EXPOSE_HEADERS,
				"Access-Control-Max-Age": MCP_CORS_MAX_AGE,
				Vary: "Origin",
			});
		}

		await next();
		applyMcpCors(c.res.headers, origin);
	};
}
