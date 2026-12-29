import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import { Hono } from "hono";

import { createMcpApp } from "@/app/mcp";
import { mcpListenPort, serveMcp } from "@/app/mcp-server";
import { resetStartupReadinessForTests } from "@/libs/readiness";
import { loadApiModules } from "@/modules/load-modules";
import { mcpApiAliasesEnabled } from "@/modules/mcp-host";
import { createApiRoutes } from "@/routes";
import { MCP_OAUTH_SCOPES } from "@/services/mcp/mcp-scopes";
import { config } from "@/utils/env";

const apiRoot = path.resolve(import.meta.dir, "../..");

afterEach(() => {
	resetStartupReadinessForTests();
	delete process.env.MCP_API_ALIASES;
	delete process.env.MCP_PORT;
});

async function postJson(app: { request: Hono["request"] }, url: string) {
	const response = await app.request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: "{}",
	});
	const body = await response.json().catch(() => null);
	return {
		status: response.status,
		body,
		wwwAuthenticate: response.headers.get("WWW-Authenticate"),
	};
}

describe.serial("mcp root host", () => {
	test("serves main MCP at / and /mcp, and Token Vault MCP at /token_vault and /token_vault/mcp", async () => {
		const app = await createMcpApp();
		for (const pathName of ["/", "/mcp"]) {
			const res = await postJson(app, `http://mcp.envsync.cloud${pathName}`);
			expect(res.status).toBe(401);
			expect(res.body.code).toBe("AGENT_AUTH_REJECTED");
		}
		for (const pathName of ["/token_vault", "/token_vault/mcp"]) {
			const res = await postJson(app, `http://mcp.envsync.cloud${pathName}`);
			expect(res.status).toBe(401);
			expect(res.body.code).toBe("AUTH_MISSING");
		}

		const oauth = await app.request("http://mcp.envsync.cloud/oauth/client");
		expect(oauth.status).toBe(401);
		expect((await oauth.json()).code).toBe("AGENT_DCR_AUTH_REJECTED");
		const prefixedOauth = await app.request("http://mcp.envsync.cloud/mcp/oauth/client");
		expect(prefixedOauth.status).toBe(401);
		expect((await prefixedOauth.json()).code).toBe("AGENT_DCR_AUTH_REJECTED");

		const agentAccess = await app.request("http://mcp.envsync.cloud/agent-access");
		expect(agentAccess.status).toBe(401);
		expect((await agentAccess.json()).code).toBe("AUTH_MISSING");
		const prefixedAccess = await app.request("http://mcp.envsync.cloud/mcp/agent-access");
		expect(prefixedAccess.status).toBe(401);
		expect((await prefixedAccess.json()).code).toBe("AUTH_MISSING");

		expect((await app.request("http://mcp.envsync.cloud/token_vault/settings")).status).toBe(404);
		expect((await app.request("http://mcp.envsync.cloud/api/mcp", { method: "POST", body: "{}" })).status).toBe(404);

		resetStartupReadinessForTests();
		const health = await app.request("http://mcp.envsync.cloud/health");
		expect(health.status).toBe(200);
		expect((await health.json()).surface).toBe("mcp");
		expect(health.status).not.toBe(401);
	});

	test("GET and DELETE on MCP transports are 405 and do not replace health or discovery", async () => {
		const app = await createMcpApp();
		for (const pathName of ["/", "/mcp", "/token_vault", "/token_vault/mcp"]) {
			for (const method of ["GET", "DELETE"] as const) {
				const response = await app.request(`http://mcp.envsync.cloud${pathName}`, { method });
				expect(response.status).toBe(405);
				expect(response.headers.get("Allow")).toBe("POST");
				expect(response.headers.get("content-type") ?? "").toContain("text/plain");
			}
		}

		const health = await app.request("http://mcp.envsync.cloud/health");
		expect(health.status).not.toBe(405);
		expect((await health.json()).surface).toBe("mcp");
		const discovery = await app.request("http://mcp.envsync.cloud/.well-known/oauth-protected-resource");
		expect(discovery.status).not.toBe(405);
		const oauth = await app.request("http://mcp.envsync.cloud/oauth/client");
		expect(oauth.status).not.toBe(405);
		const agentAccess = await app.request("http://mcp.envsync.cloud/agent-access");
		expect(agentAccess.status).not.toBe(405);
		expect((await app.request("http://mcp.envsync.cloud/token_vault/settings")).status).toBe(404);
		expect((await app.request("http://mcp.envsync.cloud/api/mcp")).status).toBe(404);
		expect((await app.request("http://mcp.envsync.cloud/api/token_vault/mcp")).status).toBe(404);

		const preflight = await app.request("http://mcp.envsync.cloud/mcp", {
			method: "OPTIONS",
			headers: { Origin: "http://127.0.0.1:6274" },
		});
		expect(preflight.status).toBe(204);

		const { app: api } = await import("@/app");
		for (const pathName of ["/api/mcp", "/api/token_vault/mcp"]) {
			for (const method of ["GET", "DELETE"] as const) {
				const response = await api.request(`http://api.lvh.me${pathName}`, { method });
				expect(response.status).toBe(405);
				expect(response.headers.get("Allow")).toBe("POST");
			}
		}
		expect((await api.request("http://api.lvh.me/health")).status).not.toBe(405);
		expect((await api.request("http://api.lvh.me/api/token_vault/settings")).status).not.toBe(405);
	});

	test("API host keeps alias paths and does not serve MCP at /", async () => {
		const { app } = await import("@/app");
		const main = await postJson(app, "http://api.lvh.me/api/mcp");
		expect(main.status).toBe(401);
		expect(main.body.code).toBe("AGENT_AUTH_REJECTED");
		expect(main.wwwAuthenticate ?? "").toContain("/.well-known/oauth-protected-resource/api/mcp");

		const vault = await postJson(app, "http://api.lvh.me/api/token_vault/mcp");
		expect(vault.status).toBe(401);
		expect(vault.body.code).toBe("AUTH_MISSING");
		expect(vault.wwwAuthenticate ?? "").toContain(
			"/.well-known/oauth-protected-resource/api/token_vault/mcp",
		);
		expect(vault.wwwAuthenticate ?? "").toContain('scope="token_vault"');

		const rootOnApiHost = await postJson(app, "http://api.lvh.me/");
		expect(rootOnApiHost.status).toBe(404);
		const rootOnMcpHostHeader = await postJson(app, "http://mcp.envsync.cloud/");
		expect(rootOnMcpHostHeader.status).toBe(404);

		const names = loadApiModules("core").map(module => module.name);
		expect(names).toContain("mcp");
		expect(names).toContain("token_vault");
	});

	test("MCP_API_ALIASES=false removes API aliases and leaves the root host mounted", async () => {
		expect(mcpApiAliasesEnabled({ MCP_API_ALIASES: undefined })).toBe(true);
		expect(mcpApiAliasesEnabled({ MCP_API_ALIASES: "true" })).toBe(true);
		expect(mcpApiAliasesEnabled({ MCP_API_ALIASES: "false" })).toBe(false);
		expect(mcpApiAliasesEnabled({ MCP_API_ALIASES: "0" })).toBe(false);

		process.env.MCP_API_ALIASES = "false";
		const names = loadApiModules("core").map(module => module.name);
		expect(names).not.toContain("mcp");
		expect(names).toContain("token_vault");

		const api = new Hono();
		api.route("/api", await createApiRoutes("core"));
		expect((await postJson(api, "http://api.lvh.me/api/mcp")).status).toBe(404);

		const vault = (await import("@/routes/token_vault.route")).default;
		expect((await postJson(vault, "http://localhost/mcp")).status).toBe(404);
		const settings = await vault.request("http://localhost/settings");
		expect(settings.status).not.toBe(404);

		const mcpApp = await createMcpApp();
		const root = await postJson(mcpApp, "http://mcp.envsync.cloud/");
		expect(root.status).toBe(401);
		expect(root.body.code).toBe("AGENT_AUTH_REJECTED");
		const tokenVault = await postJson(mcpApp, "http://mcp.envsync.cloud/token_vault");
		expect(tokenVault.status).toBe(401);
		expect(tokenVault.body.code).toBe("AUTH_MISSING");
	});

	test("MCP host discovery uses the public origin, root MCP, and /token_vault", async () => {
		const previous = {
			base: config.MCP_PUBLIC_BASE_URL,
			mcp: config.MCP_RESOURCE_PATH,
			vault: config.MCP_TOKEN_VAULT_RESOURCE_PATH,
		};
		config.MCP_PUBLIC_BASE_URL = "https://mcp.example.test";
		config.MCP_RESOURCE_PATH = "/";
		config.MCP_TOKEN_VAULT_RESOURCE_PATH = "/token_vault";
		try {
			const app = await createMcpApp();
			const root = await app.request("https://mcp.example.test/.well-known/oauth-protected-resource");
			expect(root.status).toBe(200);
			const rootBody = await root.json();
			expect(rootBody.resource).toBe("https://mcp.example.test");
			expect(rootBody.scopes_supported).toEqual(["token_vault", ...MCP_OAUTH_SCOPES]);

			const vaultMeta = await app.request(
				"https://mcp.example.test/.well-known/oauth-protected-resource/token_vault",
			);
			expect(vaultMeta.status).toBe(200);
			const vaultBody = await vaultMeta.json();
			expect(vaultBody.resource).toBe("https://mcp.example.test/token_vault");
			expect(vaultBody.scopes_supported).toEqual(["token_vault"]);

			const legacyMeta = await app.request(
				"https://mcp.example.test/.well-known/oauth-protected-resource/api/mcp",
			);
			expect(legacyMeta.status).toBe(404);

			const aliasMeta = await app.request(
				"https://mcp.example.test/.well-known/oauth-protected-resource/mcp",
			);
			expect(aliasMeta.status).toBe(200);
			expect((await aliasMeta.json()).resource).toBe("https://mcp.example.test/mcp");

			for (const pathName of ["/", "/mcp"] as const) {
				const res = await postJson(app, `https://mcp.example.test${pathName}`);
				expect(res.status).toBe(401);
				expect(res.body.code).toBe("AGENT_AUTH_REJECTED");
				const metadata =
					pathName === "/mcp"
						? 'resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource/mcp"'
						: 'resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource"';
				expect(res.wwwAuthenticate ?? "").toContain(metadata);
			}
			for (const pathName of ["/token_vault", "/token_vault/mcp"]) {
				const res = await postJson(app, `https://mcp.example.test${pathName}`);
				expect(res.status).toBe(401);
				expect(res.body.code).toBe("AUTH_MISSING");
				const header = res.wwwAuthenticate ?? "";
				expect(header).toContain(
					'resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource/token_vault"',
				);
				expect(header).toContain('scope="token_vault"');
			}

			expect((await postJson(app, "https://mcp.example.test/api/mcp")).status).toBe(404);
			expect((await postJson(app, "https://mcp.example.test/api/token_vault/mcp")).status).toBe(404);
		} finally {
			config.MCP_PUBLIC_BASE_URL = previous.base;
			config.MCP_RESOURCE_PATH = previous.mcp;
			config.MCP_TOKEN_VAULT_RESOURCE_PATH = previous.vault;
		}
	});

	test("separate MCP entrypoint boots a listener", async () => {
		const entry = readFileSync(path.join(apiRoot, "src/entrypoint.mcp.ts"), "utf8");
		expect(entry).toContain("serveMcp");
		expect(entry).toContain("./instrumentation");
		expect(entry).not.toContain("createApiApp");

		expect(mcpListenPort({ MCP_PORT: "4001" }, "4000")).toBe(4001);
		expect(mcpListenPort({}, "4000")).toBe(4000);

		resetStartupReadinessForTests();
		const server = await serveMcp({
			port: 0,
			hostname: "127.0.0.1",
			// Skip dependency boot. The startup gate stays closed, so /health is 503.
			boot: async () => {},
		});
		try {
			const health = await fetch(`http://127.0.0.1:${server.port}/health`);
			expect(health.status).toBe(503);
			expect((await health.json()).surface).toBe("mcp");
			const rpc = await fetch(`http://127.0.0.1:${server.port}/`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			});
			expect(rpc.status).toBe(401);
			expect((await rpc.json()).code).toBe("AGENT_AUTH_REJECTED");
			const vault = await fetch(`http://127.0.0.1:${server.port}/token_vault/mcp`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			});
			expect(vault.status).toBe(401);
			expect((await vault.json()).code).toBe("AUTH_MISSING");
		} finally {
			server.stop(true);
		}
	});
});
