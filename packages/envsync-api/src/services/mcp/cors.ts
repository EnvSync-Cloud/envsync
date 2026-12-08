import type { MiddlewareHandler } from "hono";

import { config } from "@/utils/env";

/**
 * Browser Origin allowlist for the MCP process.
 *
 * A missing Origin is not a browser call, so it skips this check.
 * `*` is never accepted: MCP responses echo one allowed origin.
 * An empty MCP_ALLOWED_ORIGINS keeps the built-in loopback defaults.
 * A non-empty value replaces those defaults.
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

type OriginRule =
	| { kind: "exact"; origin: string }
	| { kind: "loopback"; protocol: "http:" | "https:"; hostname: "localhost" | "127.0.0.1" | "::1" };

export function mcpAllowedOriginEntries(allowlist?: string): readonly string[] {
	if (allowlist === undefined || allowlist.trim() === "") return DEFAULT_MCP_ALLOWED_ORIGIN_ENTRIES;
	const entries = allowlist
		.split(",")
		.map(entry => entry.trim())
		.filter(Boolean);
	return entries.length > 0 ? entries : DEFAULT_MCP_ALLOWED_ORIGIN_ENTRIES;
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
	if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) return null;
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
	const normalized = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
	return MCP_ENDPOINT_PATHS.has(normalized);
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

function applyMcpCors(headers: Headers, origin: string) {
	headers.set("Access-Control-Allow-Origin", origin);
	headers.set("Access-Control-Expose-Headers", MCP_CORS_EXPOSE_HEADERS);
	headers.delete("Access-Control-Allow-Credentials");
	appendVaryOrigin(headers);
}

/**
 * Origin check and CORS for the MCP process only.
 * Discovery documents are public GET/OPTIONS responses with `Access-Control-Allow-Origin: *`.
 * MCP endpoints echo an allowlisted origin and never `*`.
 */
export function mcpOriginMiddleware(): MiddlewareHandler {
	return async (c, next) => {
		const path = c.req.path;
		const method = c.req.method;
		const origin = c.req.header("Origin");

		if (isMcpDiscoveryPath(path) && (method === "GET" || method === "OPTIONS")) {
			if (method === "OPTIONS") {
				return c.newResponse(null, 204, {
					"Access-Control-Allow-Origin": "*",
					"Access-Control-Allow-Methods": DISCOVERY_CORS_ALLOW_METHODS,
					"Access-Control-Max-Age": MCP_CORS_MAX_AGE,
				});
			}
			await next();
			c.res.headers.set("Access-Control-Allow-Origin", "*");
			c.res.headers.delete("Access-Control-Allow-Credentials");
			return;
		}

		if (!origin) {
			await next();
			return;
		}

		if (!isAllowedMcpOrigin(origin, config.MCP_ALLOWED_ORIGINS)) {
			return c.json({ error: "Origin is not allowed", code: "MCP_ORIGIN_FORBIDDEN" }, 403);
		}

		if (!isMcpEndpointPath(path)) {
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
