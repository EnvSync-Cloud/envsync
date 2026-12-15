import { afterEach, describe, expect, test } from "bun:test";
import type { Context } from "hono";

import {
	DiscoveryConfigError,
	TOKEN_VAULT_MCP_SCOPE,
	atriumMetadataUrl,
	clearOAuthDiscoveryCache,
	fallbackAuthorizationServerMetadata,
	loadAuthorizationServerMetadata,
	mcpPublicOrigin,
	normalizeIssuer,
	normalizeResourcePath,
	tokenVaultScopeDenied,
	type McpDiscoveryConfig,
} from "@/services/mcp/oauth-discovery";
import { MCP_OAUTH_SCOPES } from "@/services/mcp/mcp-scopes";
import { config } from "@/utils/env";

import { testRequest } from "../helpers/request";

const MAIN_SCOPES = [TOKEN_VAULT_MCP_SCOPE, ...MCP_OAUTH_SCOPES];

const ORIGINAL = {
	ATRIUM_ISSUER: config.ATRIUM_ISSUER,
	ATRIUM_INTERNAL_URL: config.ATRIUM_INTERNAL_URL,
	MCP_PUBLIC_BASE_URL: config.MCP_PUBLIC_BASE_URL,
	MCP_RESOURCE_PATH: config.MCP_RESOURCE_PATH,
	MCP_TOKEN_VAULT_RESOURCE_PATH: config.MCP_TOKEN_VAULT_RESOURCE_PATH,
};

function restoreConfig() {
	config.ATRIUM_ISSUER = ORIGINAL.ATRIUM_ISSUER;
	config.ATRIUM_INTERNAL_URL = ORIGINAL.ATRIUM_INTERNAL_URL;
	config.MCP_PUBLIC_BASE_URL = ORIGINAL.MCP_PUBLIC_BASE_URL;
	config.MCP_RESOURCE_PATH = ORIGINAL.MCP_RESOURCE_PATH;
	config.MCP_TOKEN_VAULT_RESOURCE_PATH = ORIGINAL.MCP_TOKEN_VAULT_RESOURCE_PATH;
	clearOAuthDiscoveryCache();
}

afterEach(() => {
	restoreConfig();
});

function sampleConfig(overrides: Partial<McpDiscoveryConfig> = {}): McpDiscoveryConfig {
	return {
		publicBaseUrl: "https://api.example.test",
		apiUrl: "https://ignored.example.test",
		port: "4000",
		issuer: "https://issuer.example.test",
		atriumInternalUrl: "http://atrium.internal.test:8080",
		mcpPath: "/api/mcp",
		tokenVaultPath: "/api/token_vault/mcp",
		...overrides,
	};
}

type FetchCall = { url: string; init?: RequestInit };

function stubFetch(responder: () => Response): { calls: FetchCall[]; impl: typeof fetch } {
	const calls: FetchCall[] = [];
	const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		calls.push({ url, init });
		return responder();
	}) as unknown as typeof fetch;
	return { calls, impl };
}

type CapturedResponse = {
	headers: Record<string, string>;
	body?: unknown;
	status?: number;
};

const DISCOVERY_CONFIG_ERROR = {
	error: "MCP discovery is not configured",
	code: "OAUTH_DISCOVERY_CONFIG",
} as const;

async function expectDiscoveryConfigError(response: Response) {
	expect(response.status).toBe(500);
	expect(await response.json()).toEqual(DISCOVERY_CONFIG_ERROR);
}

function fakeContext(path: string): { c: Context; result: CapturedResponse } {
	const result: CapturedResponse = { headers: {} };
	const c = {
		req: { path },
		header: (name: string, value: string) => {
			result.headers[name] = value;
		},
		json: (body: unknown, status?: number) => {
			result.body = body;
			result.status = status;
			return new Response(JSON.stringify(body), { status: status ?? 200 });
		},
	};
	return { c: c as unknown as Context, result };
}

describe("mcp oauth discovery fail-closed edges", () => {
	test("discovery rejects userinfo in issuer and base urls", async () => {
		expect(() => normalizeIssuer("https://user:pass@issuer.example.test")).toThrow(
			DiscoveryConfigError,
		);
		expect(() =>
			mcpPublicOrigin(sampleConfig({ publicBaseUrl: "https://user:pass@api.example.test" })),
		).toThrow(DiscoveryConfigError);
		expect(() =>
			mcpPublicOrigin(
				sampleConfig({ publicBaseUrl: undefined, apiUrl: "https://user@api.example.test" }),
			),
		).toThrow(DiscoveryConfigError);
		expect(() =>
			atriumMetadataUrl(
				"oauth",
				sampleConfig({ atriumInternalUrl: "http://user:pass@atrium.internal.test:8080" }),
			),
		).toThrow(DiscoveryConfigError);

		const originalFetch = globalThis.fetch;
		const { calls, impl } = stubFetch(() => new Response("{}"));
		globalThis.fetch = impl;
		try {
			config.ATRIUM_ISSUER = "https://user:pass@issuer.example.test";
			await expectDiscoveryConfigError(
				await testRequest("/.well-known/oauth-authorization-server"),
			);
			await expectDiscoveryConfigError(await testRequest("/.well-known/openid-configuration"));

			config.ATRIUM_ISSUER = ORIGINAL.ATRIUM_ISSUER;
			config.MCP_PUBLIC_BASE_URL = "https://user:pass@api.example.test";
			await expectDiscoveryConfigError(
				await testRequest("/.well-known/oauth-protected-resource"),
			);
			await expectDiscoveryConfigError(
				await testRequest("/.well-known/oauth-protected-resource/api/mcp"),
			);

			config.MCP_PUBLIC_BASE_URL = ORIGINAL.MCP_PUBLIC_BASE_URL;
			config.ATRIUM_INTERNAL_URL = "http://user:pass@atrium.internal.test:8080";
			await expectDiscoveryConfigError(
				await testRequest("/.well-known/oauth-authorization-server"),
			);

			expect(calls).toHaveLength(0);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("discovery rejects an unsafe resource path", async () => {
		const unsafePaths = ["/api/../mcp", "/api//mcp", "/api\\mcp", "/api/mcp?x=1", "/api/mcp#frag"];
		for (const path of unsafePaths) {
			expect(() => normalizeResourcePath(path)).toThrow(DiscoveryConfigError);
		}

		const originalFetch = globalThis.fetch;
		const { calls, impl } = stubFetch(() => new Response("{}"));
		globalThis.fetch = impl;
		try {
			for (const path of unsafePaths) {
				config.MCP_RESOURCE_PATH = path;
				config.MCP_TOKEN_VAULT_RESOURCE_PATH = "/api/token_vault/mcp";
				await expectDiscoveryConfigError(
					await testRequest("/.well-known/oauth-protected-resource"),
				);
			}

			config.MCP_RESOURCE_PATH = "/api/mcp";
			config.MCP_TOKEN_VAULT_RESOURCE_PATH = "/api//token_vault";
			await expectDiscoveryConfigError(
				await testRequest("/.well-known/oauth-protected-resource"),
			);
			expect(calls).toHaveLength(0);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("metadata fetch failure uses the local fallback", async () => {
		const cfg = sampleConfig();
		const upstreamRegistration = "https://issuer.example.test/oauth/register";
		const expected = fallbackAuthorizationServerMetadata(cfg.issuer);

		const failureCases: Array<{ name: string; responder: () => Response }> = [
			{
				name: "non-200 metadata",
				responder: () =>
					new Response(
						JSON.stringify({
							issuer: cfg.issuer,
							registration_endpoint: upstreamRegistration,
						}),
						{ status: 503 },
					),
			},
			{
				name: "body read throw",
				responder: () =>
					({
						ok: true,
						status: 200,
						text: async () => {
							throw new Error("stream reset");
						},
					}) as unknown as Response,
			},
			{
				name: "invalid JSON",
				responder: () => new Response("<<<not json>>>", { status: 200 }),
			},
			{
				name: "oversized body",
				responder: () => {
					const body = JSON.stringify({
						issuer: cfg.issuer,
						authorization_endpoint: "https://evil.example.test/oauth/authorize",
						token_endpoint: "https://evil.example.test/oauth/token",
						registration_endpoint: upstreamRegistration,
						pad: "x".repeat(1_000_000),
					});
					if (body.length <= 1_000_000) {
						throw new Error("oversized fixture must exceed the metadata byte cap");
					}
					return new Response(body, { status: 200 });
				},
			},
			{
				name: "issuer mismatch",
				responder: () =>
					Response.json({
						issuer: "https://other.example.test",
						token_endpoint: "https://other.example.test/oauth/token",
						registration_endpoint: upstreamRegistration,
					}),
			},
			{
				name: "issuer compare throw",
				responder: () =>
					Response.json({
						issuer: "not a valid url",
						registration_endpoint: upstreamRegistration,
					}),
			},
			{
				name: "missing issuer",
				responder: () => Response.json({ registration_endpoint: upstreamRegistration }),
			},
			{
				name: "empty body",
				responder: () => new Response("", { status: 200 }),
			},
			{
				name: "JSON array",
				responder: () => new Response("[]", { status: 200 }),
			},
			{
				name: "JSON null",
				responder: () => new Response("null", { status: 200 }),
			},
		];

		const metadataUrl =
			"http://atrium.internal.test:8080/.well-known/oauth-authorization-server";
		let document: Record<string, unknown> = {};
		for (const { name, responder } of failureCases) {
			clearOAuthDiscoveryCache();
			const { calls, impl } = stubFetch(responder);
			document = await loadAuthorizationServerMetadata("oauth", cfg, impl);
			try {
				expect(calls).toHaveLength(1);
				expect(calls[0]?.url).toBe(metadataUrl);
				expect(calls[0]?.init?.redirect).toBe("error");
				expect(document).toMatchObject(expected);
				expect(document.registration_endpoint).toBeUndefined();
				expect(document.pad).toBeUndefined();
				const encoded = JSON.stringify(document);
				expect(encoded).not.toContain("oauth/register");
				expect(encoded).not.toContain("evil.example.test");
				expect(document.scopes_supported).toEqual(MAIN_SCOPES);
			} catch (err) {
				throw new Error(`fallback case "${name}" failed: ${err}`);
			}
		}

		// A cached fallback is served without a second fetch.
		const cached = stubFetch(() => {
			throw new Error("fetch must not run on a cache hit");
		});
		expect(await loadAuthorizationServerMetadata("oauth", cfg, cached.impl)).toEqual(document);
		expect(cached.calls).toHaveLength(0);
	});

	test("metadata fetch does not follow a redirect", async () => {
		const cfg = sampleConfig();
		clearOAuthDiscoveryCache();
		const { calls, impl } = stubFetch(
			() =>
				new Response(null, {
					status: 302,
					headers: { location: "http://evil.example.test/.well-known/openid-configuration" },
				}),
		);

		const document = await loadAuthorizationServerMetadata("oauth", cfg, impl);
		expect(calls).toHaveLength(1);
		expect(calls[0]?.url).toBe("http://atrium.internal.test:8080/.well-known/oauth-authorization-server");
		expect(calls[0]?.init?.redirect).toBe("error");
		expect(document.issuer).toBe("https://issuer.example.test");
		expect(document.token_endpoint).toBe("https://issuer.example.test/oauth/token");
		expect(document.registration_endpoint).toBeUndefined();
		expect(JSON.stringify(document)).not.toContain("evil.example.test");
	});

	test("config errors leave the 401 and 403 challenges fail-closed", async () => {
		config.MCP_PUBLIC_BASE_URL = "https://user:pass@api.example.test";

		const mcp = await testRequest("/api/mcp", {
			method: "POST",
			body: { jsonrpc: "2.0", id: 1, method: "initialize" },
		});
		expect(mcp.status).toBe(401);
		const mcpBody = await mcp.json();
		expect(mcpBody.code).toBe("AGENT_AUTH_REJECTED");
		expect(JSON.stringify(mcpBody)).not.toContain("user:pass");
		const mcpHeader = mcp.headers.get("WWW-Authenticate") ?? "";
		expect(mcpHeader).not.toContain("resource_metadata");
		expect(mcpHeader).not.toContain("user:pass");

		const { c, result } = fakeContext("/api/mcp");
		tokenVaultScopeDenied(c, "mcp");
		expect(result.status).toBe(403);
		expect((result.body as { code?: string }).code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");
		expect(JSON.stringify(result.body)).not.toContain("user:pass");
		const vaultHeader = result.headers["WWW-Authenticate"] ?? "";
		expect(vaultHeader).not.toContain("resource_metadata");
		expect(vaultHeader).not.toContain("user:pass");
	});
});
