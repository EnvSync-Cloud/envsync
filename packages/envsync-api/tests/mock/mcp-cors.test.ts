import { afterEach, describe, expect, test } from "bun:test";
import type { Hono } from "hono";

import { createMcpApp } from "@/app/mcp";
import {
	DISCOVERY_CORS_ALLOW_METHODS,
	MCP_CORS_ALLOW_HEADERS,
	MCP_CORS_ALLOW_METHODS,
	MCP_CORS_EXPOSE_HEADERS,
	MCP_CORS_MAX_AGE,
	MCP_INSPECTOR_DEFAULT_ORIGIN,
	MCP_INSPECTOR_LOCALHOST_ORIGIN,
	isAllowedMcpOrigin,
	mcpAllowedOriginEntries,
} from "@/services/mcp/cors";
import { clearOAuthDiscoveryCache } from "@/services/mcp/oauth-discovery";
import { config } from "@/utils/env";

const ORIGINAL_ALLOWLIST = config.MCP_ALLOWED_ORIGINS;
const EVIL_ORIGIN = "https://evil.example";

afterEach(() => {
	config.MCP_ALLOWED_ORIGINS = ORIGINAL_ALLOWLIST;
	clearOAuthDiscoveryCache();
});

function corsHeaderEntries(response: Response) {
	const entries: string[] = [];
	response.headers.forEach((value, key) => {
		if (key.toLowerCase().startsWith("access-control-")) entries.push(`${key}: ${value}`);
	});
	return entries;
}

async function call(app: Hono, path: string, method: string, origin?: string) {
	const headers = new Headers({ "content-type": "application/json" });
	if (origin) headers.set("Origin", origin);
	return app.request(`https://mcp.example.test${path}`, {
		method,
		headers,
		body: method === "GET" || method === "DELETE" || method === "OPTIONS" ? undefined : "{}",
	});
}

describe("mcp origin allowlist", () => {
	test("defaults allow loopback ports and the inspector origins", () => {
		expect(mcpAllowedOriginEntries()).toContain("http://localhost:*");
		expect(mcpAllowedOriginEntries()).toContain("https://127.0.0.1:*");
		expect(mcpAllowedOriginEntries()).toContain("http://[::1]:*");
		expect(mcpAllowedOriginEntries()).toContain(MCP_INSPECTOR_DEFAULT_ORIGIN);
		expect(mcpAllowedOriginEntries()).toContain(MCP_INSPECTOR_LOCALHOST_ORIGIN);

		expect(isAllowedMcpOrigin(MCP_INSPECTOR_DEFAULT_ORIGIN)).toBe(true);
		expect(isAllowedMcpOrigin(MCP_INSPECTOR_LOCALHOST_ORIGIN)).toBe(true);
		expect(isAllowedMcpOrigin("http://127.0.0.1:59999")).toBe(true);
		expect(isAllowedMcpOrigin("https://localhost:8443")).toBe(true);
		expect(isAllowedMcpOrigin("http://[::1]:8080")).toBe(true);
		expect(isAllowedMcpOrigin("https://[::1]")).toBe(true);
		expect(isAllowedMcpOrigin("http://localhost")).toBe(true);
	});

	test("defaults reject other hosts, the null origin, and header tricks", () => {
		for (const origin of [
			EVIL_ORIGIN,
			"http://localhost.evil.com",
			"http://evil.localhost",
			"http://127.0.0.1.evil.com",
			"http://0.0.0.0:6274",
			"http://[::ffff:127.0.0.1]:6274",
			"null",
			"*",
			"http://localhost:6274/mcp",
			"http://user@localhost:6274",
			"http://localhost:6274\r\nX-Injected: 1",
		]) {
			expect(isAllowedMcpOrigin(origin)).toBe(false);
		}
		expect(isAllowedMcpOrigin(undefined)).toBe(false);
		expect(isAllowedMcpOrigin("")).toBe(false);
	});

	test("a non-empty allowlist replaces the defaults and ignores *", () => {
		const custom = " https://app.example.test , http://localhost:* , * ";
		expect(isAllowedMcpOrigin("https://app.example.test", custom)).toBe(true);
		expect(isAllowedMcpOrigin("http://localhost:6274", custom)).toBe(true);
		expect(isAllowedMcpOrigin("http://127.0.0.1:6274", custom)).toBe(false);
		expect(isAllowedMcpOrigin(EVIL_ORIGIN, custom)).toBe(false);
		expect(isAllowedMcpOrigin(EVIL_ORIGIN, "*")).toBe(false);
		expect(isAllowedMcpOrigin("http://localhost:6274", "   ")).toBe(true);
	});
});

describe.serial("mcp host CORS", () => {
	test("allows an inspector origin and a loopback port through to auth", async () => {
		const app = await createMcpApp();
		for (const path of ["/", "/mcp"]) {
			for (const origin of [MCP_INSPECTOR_DEFAULT_ORIGIN, "http://127.0.0.1:59999"]) {
				const response = await call(app, path, "POST", origin);
				expect(response.status).toBe(401);
				expect((await response.json()).code).toBe("AGENT_AUTH_REJECTED");
				expect(response.headers.get("WWW-Authenticate") ?? "").toContain("resource_metadata=");
				expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
				expect(response.headers.get("Access-Control-Allow-Origin")).not.toBe("*");
				expect(response.headers.get("Access-Control-Expose-Headers")).toBe(MCP_CORS_EXPOSE_HEADERS);
				expect(response.headers.get("Access-Control-Allow-Credentials")).toBeNull();
				expect(response.headers.get("Vary")).toBe("Origin");
			}
		}
	});

	test("rejects a disallowed origin with 403 and no CORS headers", async () => {
		const app = await createMcpApp();
		for (const path of ["/", "/mcp", "/token_vault", "/token_vault/mcp"]) {
			for (const method of ["POST", "GET", "DELETE", "OPTIONS"]) {
				const response = await call(app, path, method, EVIL_ORIGIN);
				const body = await response.json();
				expect(response.status).toBe(403);
				expect(body.code).toBe("MCP_ORIGIN_FORBIDDEN");
				expect(JSON.stringify(body)).not.toContain(EVIL_ORIGIN);
				expect(corsHeaderEntries(response)).toEqual([]);
				expect(response.headers.get("Vary")).toBeNull();
				expect(response.headers.get("WWW-Authenticate")).toBeNull();
			}
		}
	});

	test("lets a request with no Origin through to normal auth", async () => {
		const app = await createMcpApp();
		for (const path of ["/", "/mcp"]) {
			const response = await call(app, path, "POST");
			expect(response.status).toBe(401);
			expect((await response.json()).code).toBe("AGENT_AUTH_REJECTED");
			expect(response.headers.get("WWW-Authenticate") ?? "").toContain("resource_metadata=");
			expect(corsHeaderEntries(response)).toEqual([]);
		}
		const health = await call(app, "/health", "GET");
		expect(health.status).not.toBe(403);
		expect(corsHeaderEntries(health)).toEqual([]);
	});

	test("answers MCP preflight for an allowed origin", async () => {
		const app = await createMcpApp();
		for (const path of ["/", "/mcp"]) {
			const response = await call(app, path, "OPTIONS", MCP_INSPECTOR_LOCALHOST_ORIGIN);
			expect(response.status).toBe(204);
			expect(response.headers.get("Access-Control-Allow-Origin")).toBe(MCP_INSPECTOR_LOCALHOST_ORIGIN);
			expect(response.headers.get("Access-Control-Allow-Origin")).not.toBe("*");
			expect(response.headers.get("Access-Control-Allow-Methods")).toBe(MCP_CORS_ALLOW_METHODS);
			expect(response.headers.get("Access-Control-Allow-Headers")).toBe(MCP_CORS_ALLOW_HEADERS);
			expect(response.headers.get("Access-Control-Expose-Headers")).toBe(MCP_CORS_EXPOSE_HEADERS);
			expect(response.headers.get("Access-Control-Max-Age")).toBe(MCP_CORS_MAX_AGE);
			expect(response.headers.get("Access-Control-Allow-Credentials")).toBeNull();
			expect(response.headers.get("Vary")).toBe("Origin");
		}
	});

	test("applies the same CORS headers to GET and DELETE on the MCP paths", async () => {
		const app = await createMcpApp();
		for (const method of ["GET", "DELETE"]) {
			const response = await call(app, "/mcp", method, "https://localhost");
			expect(response.status).not.toBe(403);
			expect(response.headers.get("Access-Control-Allow-Origin")).toBe("https://localhost");
			expect(response.headers.get("Access-Control-Expose-Headers")).toBe(MCP_CORS_EXPOSE_HEADERS);
			expect(response.headers.get("Vary")).toBe("Origin");
		}
	});

	test("uses a configured allowlist instead of the defaults", async () => {
		config.MCP_ALLOWED_ORIGINS = "https://app.example.test";
		const app = await createMcpApp();
		const allowed = await call(app, "/", "POST", "https://app.example.test");
		expect(allowed.status).toBe(401);
		expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe("https://app.example.test");
		expect(allowed.headers.get("Vary")).toBe("Origin");

		const inspector = await call(app, "/", "POST", MCP_INSPECTOR_DEFAULT_ORIGIN);
		expect(inspector.status).toBe(403);
		expect(corsHeaderEntries(inspector)).toEqual([]);
	});

	test("serves discovery documents cross-origin without credentials", async () => {
		const app = await createMcpApp();
		const protectedResource = await call(
			app,
			"/.well-known/oauth-protected-resource",
			"GET",
			EVIL_ORIGIN,
		);
		expect(protectedResource.status).toBe(200);
		expect(protectedResource.headers.get("Access-Control-Allow-Origin")).toBe("*");
		expect(protectedResource.headers.get("Access-Control-Allow-Credentials")).toBeNull();
		expect(protectedResource.headers.get("Vary")).toBeNull();
		expect(await protectedResource.json()).toHaveProperty("resource");

		const missing = await call(
			app,
			"/.well-known/oauth-protected-resource/not-a-resource",
			"GET",
			EVIL_ORIGIN,
		);
		expect(missing.status).toBe(404);
		expect(missing.headers.get("Access-Control-Allow-Origin")).toBe("*");

		for (const path of [
			"/.well-known/oauth-authorization-server",
			"/.well-known/openid-configuration",
		]) {
			const response = await call(app, path, "GET", EVIL_ORIGIN);
			expect(response.status).toBe(200);
			expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
			expect(response.headers.get("Access-Control-Allow-Credentials")).toBeNull();
			expect(await response.json()).toHaveProperty("issuer");
		}

		const preflight = await call(app, "/.well-known/oauth-protected-resource", "OPTIONS", EVIL_ORIGIN);
		expect(preflight.status).toBe(204);
		expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe("*");
		expect(preflight.headers.get("Access-Control-Allow-Methods")).toBe(DISCOVERY_CORS_ALLOW_METHODS);
		expect(preflight.headers.get("Access-Control-Allow-Credentials")).toBeNull();
		expect(preflight.headers.get("Vary")).toBeNull();
	});
});
