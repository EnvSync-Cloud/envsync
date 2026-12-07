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
	return { status: response.status, body };
}

describe("mcp root host", () => {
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

		const health = await app.request("http://mcp.envsync.cloud/health");
		expect([200, 503]).toContain(health.status);
		expect((await health.json()).surface).toBe("mcp");
		expect(health.status).not.toBe(401);
	});

	test("API host keeps alias paths and does not serve MCP at /", async () => {
		const { app } = await import("@/app");
		const main = await postJson(app, "http://api.lvh.me/api/mcp");
		expect(main.status).toBe(401);
		expect(main.body.code).toBe("AGENT_AUTH_REJECTED");

		const vault = await postJson(app, "http://api.lvh.me/api/token_vault/mcp");
		expect(vault.status).toBe(401);
		expect(vault.body.code).toBe("AUTH_MISSING");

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

	test("separate MCP entrypoint boots a listener", async () => {
		const entry = readFileSync(path.join(apiRoot, "src/entrypoint.mcp.ts"), "utf8");
		expect(entry).toContain("serveMcp");
		expect(entry).toContain("./instrumentation");
		expect(entry).not.toContain("createApiApp");

		expect(mcpListenPort({ MCP_PORT: "4001" }, "4000")).toBe(4001);
		expect(mcpListenPort({}, "4000")).toBe(4000);

		const server = await serveMcp({
			port: 0,
			hostname: "127.0.0.1",
			boot: async () => {},
		});
		try {
			const health = await fetch(`http://127.0.0.1:${server.port}/health`);
			expect([200, 503]).toContain(health.status);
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
