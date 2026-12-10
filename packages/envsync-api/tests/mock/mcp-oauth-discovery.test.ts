import { afterEach, describe, expect, test } from "bun:test";

import {
	TOKEN_VAULT_MCP_SCOPE,
	advertiseTokenVaultScope,
	atriumMetadataUrl,
	clearOAuthDiscoveryCache,
	discoveryConfigFromEnv,
	fallbackAuthorizationServerMetadata,
	loadAuthorizationServerMetadata,
	mcpPublicOrigin,
	mcpResourceAudiences,
	mcpResourceIdentifier,
	normalizeIssuer,
	protectedResourceDocument,
	protectedResourceForRequestPath,
	protectedResourceMetadataUrl,
	resourceById,
	resourceForPath,
	wwwAuthenticateChallenge,
	type McpDiscoveryConfig,
} from "@/services/mcp/oauth-discovery";
import { MCP_OAUTH_SCOPES } from "@/services/mcp/mcp-scopes";
import { config } from "@/utils/env";

import { testRequest } from "../helpers/request";

const MAIN_SCOPES = [TOKEN_VAULT_MCP_SCOPE, ...MCP_OAUTH_SCOPES];

const ORIGINAL = {
	MCP_PUBLIC_BASE_URL: config.MCP_PUBLIC_BASE_URL,
	MCP_RESOURCE_PATH: config.MCP_RESOURCE_PATH,
	MCP_TOKEN_VAULT_RESOURCE_PATH: config.MCP_TOKEN_VAULT_RESOURCE_PATH,
};

function restoreConfig() {
	config.MCP_PUBLIC_BASE_URL = ORIGINAL.MCP_PUBLIC_BASE_URL;
	config.MCP_RESOURCE_PATH = ORIGINAL.MCP_RESOURCE_PATH;
	config.MCP_TOKEN_VAULT_RESOURCE_PATH = ORIGINAL.MCP_TOKEN_VAULT_RESOURCE_PATH;
	clearOAuthDiscoveryCache();
}

function configuredIssuer(): string {
	return normalizeIssuer(config.ATRIUM_ISSUER);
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

describe("mcp oauth discovery urls", () => {
	test("builds API-host and root-host resource URLs from config", () => {
		const onApi = sampleConfig();
		expect(mcpPublicOrigin(onApi)).toBe("https://api.example.test");
		expect(mcpResourceIdentifier(onApi, "/api/mcp")).toBe("https://api.example.test/api/mcp");
		expect(protectedResourceMetadataUrl(onApi, "/api/mcp")).toBe(
			"https://api.example.test/.well-known/oauth-protected-resource/api/mcp",
		);
		expect(protectedResourceMetadataUrl(onApi, "/api/token_vault/mcp")).toBe(
			"https://api.example.test/.well-known/oauth-protected-resource/api/token_vault/mcp",
		);
		expect(mcpResourceAudiences(onApi)).toEqual(["https://api.example.test/api/mcp"]);
		expect(protectedResourceForRequestPath(onApi, "/mcp")).toBeNull();
		expect(protectedResourceForRequestPath(onApi, "/api/mcp")?.resource).toBe(
			"https://api.example.test/api/mcp",
		);

		const onRoot = sampleConfig({
			publicBaseUrl: "https://mcp.example.test",
			mcpPath: "/",
		});
		expect(mcpResourceIdentifier(onRoot, "/")).toBe("https://mcp.example.test");
		expect(protectedResourceMetadataUrl(onRoot, "/")).toBe(
			"https://mcp.example.test/.well-known/oauth-protected-resource",
		);
		expect(mcpResourceAudiences(onRoot)).toEqual([
			"https://mcp.example.test",
			"https://mcp.example.test/mcp",
		]);
		expect(protectedResourceForRequestPath(onRoot, "/")?.resource).toBe("https://mcp.example.test");
		expect(protectedResourceForRequestPath(onRoot, "/mcp")).toMatchObject({
			resource: "https://mcp.example.test/mcp",
			resource_name: "EnvSync MCP",
			scopes_supported: MAIN_SCOPES,
		});
		expect(
			JSON.stringify(protectedResourceDocument(onRoot, resourceById(onRoot, "mcp"))),
		).not.toContain("envsync.cloud");
		expect(
			protectedResourceDocument(
				sampleConfig({ issuer: "https://issuer.example.test/" }),
				resourceById(onApi, "mcp"),
			).authorization_servers,
		).toEqual(["https://issuer.example.test"]);
	});

	test("points authorization-server fetches at the internal origin", () => {
		const cfg = sampleConfig();
		expect(atriumMetadataUrl("oauth", cfg)).toBe(
			"http://atrium.internal.test:8080/.well-known/oauth-authorization-server",
		);
		expect(atriumMetadataUrl("oidc", cfg)).toBe(
			"http://atrium.internal.test:8080/.well-known/openid-configuration",
		);
		const withPath = sampleConfig({ issuer: "https://issuer.example.test/realms/app" });
		expect(atriumMetadataUrl("oauth", withPath)).toBe(
			"http://atrium.internal.test:8080/.well-known/oauth-authorization-server/realms/app",
		);
		expect(atriumMetadataUrl("oidc", withPath)).toBe(
			"http://atrium.internal.test:8080/realms/app/.well-known/openid-configuration",
		);
	});

	test("fallback metadata only lists endpoints this API already calls", () => {
		const document = fallbackAuthorizationServerMetadata("https://issuer.example.test/");
		expect(document.issuer).toBe("https://issuer.example.test");
		expect(document.authorization_endpoint).toBe("https://issuer.example.test/oauth/authorize");
		expect(document.token_endpoint).toBe("https://issuer.example.test/oauth/token");
		expect(document.jwks_uri).toBe("https://issuer.example.test/oidc/jwks");
		expect(document.revocation_endpoint).toBe("https://issuer.example.test/oauth/revoke");
		expect(document.end_session_endpoint).toBe("https://issuer.example.test/oauth/logout");
		expect(document.registration_endpoint).toBeUndefined();
		expect(document.introspection_endpoint).toBeUndefined();
	});
});

describe("mcp oauth discovery routes", () => {
	test("serves protected resource metadata for the configured API paths", async () => {
		config.MCP_PUBLIC_BASE_URL = "https://api.example.test";
		config.MCP_RESOURCE_PATH = "/api/mcp";
		config.MCP_TOKEN_VAULT_RESOURCE_PATH = "/api/token_vault/mcp";
		const issuer = configuredIssuer();

		const root = await testRequest("/.well-known/oauth-protected-resource");
		expect(root.status).toBe(200);
		expect(root.headers.get("content-type") ?? "").toContain("application/json");
		const rootBody = await root.json();
		expect(rootBody).toEqual({
			resource: "https://api.example.test/api/mcp",
			authorization_servers: [issuer],
			bearer_methods_supported: ["header"],
			resource_name: "EnvSync MCP",
			scopes_supported: MAIN_SCOPES,
		});

		const suffixed = await testRequest("/.well-known/oauth-protected-resource/api/mcp");
		expect(suffixed.status).toBe(200);
		expect(await suffixed.json()).toEqual(rootBody);

		const vault = await testRequest("/.well-known/oauth-protected-resource/api/token_vault/mcp");
		expect(vault.status).toBe(200);
		expect(await vault.json()).toEqual({
			resource: "https://api.example.test/api/token_vault/mcp",
			authorization_servers: [issuer],
			bearer_methods_supported: ["header"],
			resource_name: "EnvSync Token Vault",
			scopes_supported: [TOKEN_VAULT_MCP_SCOPE],
		});
		expect(JSON.stringify(rootBody)).not.toContain("envsync.cloud");

		const missing = await testRequest("/.well-known/oauth-protected-resource/api/other");
		expect(missing.status).toBe(404);
		expect((await missing.json()).code).toBe("OAUTH_RESOURCE_UNKNOWN");

		const bareAlias = await testRequest("/.well-known/oauth-protected-resource/mcp");
		expect(bareAlias.status).toBe(404);
		expect((await bareAlias.json()).code).toBe("OAUTH_RESOURCE_UNKNOWN");
	});

	test("serves the root protected-resource document when MCP is the host root", async () => {
		config.MCP_PUBLIC_BASE_URL = "https://mcp.example.test";
		config.MCP_RESOURCE_PATH = "/";

		const root = await testRequest("/.well-known/oauth-protected-resource");
		expect(root.status).toBe(200);
		const body = await root.json();
		expect(body.resource).toBe("https://mcp.example.test");
		expect(body.authorization_servers).toEqual([configuredIssuer()]);
		expect(JSON.stringify(body)).not.toContain("envsync.cloud");
		expect(JSON.stringify(body)).not.toContain("api.lvh.me");

		const alias = await testRequest("/.well-known/oauth-protected-resource/mcp");
		expect(alias.status).toBe(200);
		const aliasBody = await alias.json();
		expect(aliasBody.resource).toBe("https://mcp.example.test/mcp");
		expect(aliasBody.authorization_servers).toEqual([configuredIssuer()]);
		expect(aliasBody.scopes_supported).toEqual(MAIN_SCOPES);
		expect(aliasBody.resource_name).toBe("EnvSync MCP");
		expect(JSON.stringify(aliasBody)).not.toContain("envsync.cloud");

		const oldPath = await testRequest("/.well-known/oauth-protected-resource/api/mcp");
		expect(oldPath.status).toBe(404);
	});

	test("uses API_URL and ATRIUM_ISSUER when the MCP base URL is unset", async () => {
		config.MCP_PUBLIC_BASE_URL = undefined;
		config.MCP_RESOURCE_PATH = undefined;
		config.MCP_TOKEN_VAULT_RESOURCE_PATH = undefined;
		const cfg = discoveryConfigFromEnv();
		const expected = protectedResourceDocument(cfg, resourceById(cfg, "mcp"));

		const res = await testRequest("/.well-known/oauth-protected-resource/api/mcp");
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual(expected);
		expect(expected.resource).toBe(`${new URL(config.API_URL ?? "").origin}/api/mcp`);
		expect(expected.authorization_servers).toEqual([config.ATRIUM_ISSUER.replace(/\/$/, "")]);
	});

	test("proxies Atrium metadata and falls back without replacing global fetch", async () => {
		const cfg = sampleConfig();
		const calls: string[] = [];
		const atrium = {
			issuer: "https://issuer.example.test",
			authorization_endpoint: "https://issuer.example.test/oauth/authorize",
			token_endpoint: "https://issuer.example.test/oauth/token",
			jwks_uri: "https://issuer.example.test/oidc/jwks",
			registration_endpoint: "https://issuer.example.test/oauth/register",
			scopes_supported: ["openid", "profile", "email"],
			from_atrium: true,
		};
		const fetchImpl = (async (input: RequestInfo | URL) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
			calls.push(url);
			return Response.json(atrium);
		}) as unknown as typeof fetch;

		clearOAuthDiscoveryCache();
		const proxied = await loadAuthorizationServerMetadata("oauth", cfg, fetchImpl);
		expect(proxied.issuer).toBe(atrium.issuer);
		expect(proxied.from_atrium).toBe(true);
		expect(proxied.authorization_endpoint).toBe(atrium.authorization_endpoint);
		expect(proxied.registration_endpoint).toBeUndefined();
		expect(proxied.scopes_supported).toEqual(["openid", "profile", "email", ...MAIN_SCOPES]);
		clearOAuthDiscoveryCache();
		expect((await loadAuthorizationServerMetadata("oidc", cfg, fetchImpl)).issuer).toBe(
			"https://issuer.example.test",
		);
		expect(calls).toEqual([
			"http://atrium.internal.test:8080/.well-known/oauth-authorization-server",
			"http://atrium.internal.test:8080/.well-known/openid-configuration",
		]);

		clearOAuthDiscoveryCache();
		const failing = (async () => {
			throw new Error("connection refused");
		}) as unknown as typeof fetch;
		const fallback = await loadAuthorizationServerMetadata("oauth", cfg, failing);
		expect(fallback.issuer).toBe("https://issuer.example.test");
		expect(fallback.token_endpoint).toBe("https://issuer.example.test/oauth/token");
		expect(fallback.registration_endpoint).toBeUndefined();
		expect(fallback.scopes_supported).toEqual(MAIN_SCOPES);

		clearOAuthDiscoveryCache();
		const mismatch = (async () =>
			Response.json({
				issuer: "https://other.example.test",
				token_endpoint: "https://other.example.test/oauth/token",
				registration_endpoint: "https://other.example.test/oauth/register",
			})) as unknown as typeof fetch;
		const rejected = await loadAuthorizationServerMetadata("oidc", cfg, mismatch);
		expect(rejected.issuer).toBe("https://issuer.example.test");
		expect(rejected.registration_endpoint).toBeUndefined();
		expect(JSON.stringify(rejected)).not.toContain("other.example.test");
	});

	test("serves authorization-server and OIDC documents for the configured issuer", async () => {
		const oauth = await testRequest("/.well-known/oauth-authorization-server");
		expect(oauth.status).toBe(200);
		expect(oauth.headers.get("content-type") ?? "").toContain("application/json");
		const oauthBody = await oauth.json();
		expect(oauthBody.issuer).toBe(configuredIssuer());
		expect(oauthBody.token_endpoint).toBe(`${configuredIssuer()}/oauth/token`);
		expect(oauthBody.scopes_supported).toContain(TOKEN_VAULT_MCP_SCOPE);

		clearOAuthDiscoveryCache();
		const oidc = await testRequest("/.well-known/openid-configuration");
		expect(oidc.status).toBe(200);
		expect((await oidc.json()).issuer).toBe(configuredIssuer());
	});

	test("adds resource_metadata on MCP 401s and a token_vault scope on Token Vault", async () => {
		config.MCP_PUBLIC_BASE_URL = "https://api.example.test";
		config.MCP_RESOURCE_PATH = "/api/mcp";
		config.MCP_TOKEN_VAULT_RESOURCE_PATH = "/api/token_vault/mcp";
		const cfg = discoveryConfigFromEnv();
		const mcpMetadata = protectedResourceMetadataUrl(cfg, "/api/mcp");
		const vaultMetadata = protectedResourceMetadataUrl(cfg, "/api/token_vault/mcp");

		const mcp = await testRequest("/api/mcp", {
			method: "POST",
			body: { jsonrpc: "2.0", id: 1, method: "initialize" },
		});
		expect(mcp.status).toBe(401);
		expect((await mcp.json()).code).toBe("AGENT_AUTH_REJECTED");
		const mcpHeader = mcp.headers.get("WWW-Authenticate") ?? "";
		expect(mcpHeader).toBe(wwwAuthenticateChallenge(mcpMetadata, []));
		expect(mcpHeader).toContain(`resource_metadata="${mcpMetadata}"`);
		expect(mcpHeader).not.toContain("scope=");
		expect(mcpHeader).not.toContain("envsync.cloud");

		const vault = await testRequest("/api/token_vault/mcp", {
			method: "POST",
			body: { jsonrpc: "2.0", id: 1, method: "initialize" },
		});
		expect(vault.status).toBe(401);
		expect((await vault.json()).code).toBe("AUTH_MISSING");
		const vaultHeader = vault.headers.get("WWW-Authenticate") ?? "";
		expect(vaultHeader).toBe(wwwAuthenticateChallenge(vaultMetadata, [TOKEN_VAULT_MCP_SCOPE]));
		expect(vaultHeader).toContain(`resource_metadata="${vaultMetadata}"`);
		expect(vaultHeader).toContain(`scope="${TOKEN_VAULT_MCP_SCOPE}"`);

		const metadata = await testRequest(new URL(vaultMetadata).pathname);
		expect(metadata.status).toBe(200);
		expect((await metadata.json()).scopes_supported).toEqual([TOKEN_VAULT_MCP_SCOPE]);

		const mainMetadata = await testRequest(new URL(mcpMetadata).pathname);
		expect(mainMetadata.status).toBe(200);
		expect((await mainMetadata.json()).scopes_supported).toEqual(MAIN_SCOPES);
		expect(advertiseTokenVaultScope({ scopes_supported: ["openid", TOKEN_VAULT_MCP_SCOPE] }).scopes_supported).toEqual([
			"openid",
			...MAIN_SCOPES,
		]);
	});

	test("does not replace health or version routes", async () => {
		const health = await testRequest("/health");
		expect(health.status).not.toBe(404);
		const version = await testRequest("/version");
		expect(version.status).toBe(200);
		expect((await version.json()).version).toEqual(expect.any(String));
	});

	test("keeps an API-key rejection on /api/mcp and still sends the challenge", async () => {
		config.MCP_PUBLIC_BASE_URL = "https://api.example.test";
		const keyed = await testRequest("/api/mcp", {
			method: "POST",
			apiKey: "static-key",
			body: { jsonrpc: "2.0", id: 1, method: "initialize" },
		});
		expect(keyed.status).toBe(401);
		expect((await keyed.json()).code).toBe("AGENT_AUTH_REJECTED");
		expect(keyed.headers.get("WWW-Authenticate") ?? "").toContain(
			'resource_metadata="https://api.example.test/.well-known/oauth-protected-resource/api/mcp"',
		);
		expect(resourceForPath(discoveryConfigFromEnv(), "/api/mcp")?.id).toBe("mcp");
	});
});
