import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { testRequest } from "../../helpers/request";
import { checkServiceHealth, seedE2EOrg, type E2ESeed } from "../helpers/real-auth";

let seed: E2ESeed;
let webToken = "";
let previousTokenVault: string | undefined;

beforeAll(async () => {
	previousTokenVault = process.env.TOKEN_VAULT;
	process.env.TOKEN_VAULT = "on";
	await checkServiceHealth();
	seed = await seedE2EOrg();
	webToken = seed.masterUser.token;
	const enabled = await testRequest("/api/token_vault/settings", {
		method: "PUT",
		token: webToken,
		body: { enabled: true },
	});
	if (enabled.status !== 200) {
		const body = await enabled.json<{ code?: string }>();
		throw new Error(`token vault enable failed status=${enabled.status} code=${body.code ?? ""}`);
	}
});

afterAll(() => {
	if (previousTokenVault === undefined) delete process.env.TOKEN_VAULT;
	else process.env.TOKEN_VAULT = previousTokenVault;
});

describe("connector catalog e2e", () => {
	test("dashboard catalog lists API and MCP presets and attaches Firecrawl", async () => {
		const catalog = await testRequest("/api/machine_vault/connector-catalog", { token: webToken });
		expect(catalog.status).toBe(200);
		const body = await catalog.json<{
			version: string;
			connectors: Array<{ id: string; kind: string }>;
		}>();
		expect(body.connectors.filter(item => item.kind === "api").length).toBeGreaterThanOrEqual(11);
		expect(body.connectors.filter(item => item.kind === "mcp").length).toBeGreaterThanOrEqual(10);
		expect(body.connectors.some(item => item.id === "slack-mcp")).toBe(true);
		expect(body.connectors.some(item => item.id === "notion-mcp")).toBe(true);
		expect(body.connectors.some(item => item.id === "vercel")).toBe(true);
		expect(body.connectors.some(item => item.id === "zapier-mcp")).toBe(true);

		const name = `E2E Catalog Group ${Date.now()}`;
		const created = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name },
		});
		expect(created.status).toBe(201);

		const attached = await testRequest(
			`/api/machine_vault/access-groups/${encodeURIComponent(name)}/integrations`,
			{
				method: "POST",
				token: webToken,
				body: { catalog_id: "firecrawl", secret: "fc-e2e-catalog-secret" },
			},
		);
		expect(attached.status).toBe(201);
		const attachedBody = await attached.json<{ host: string; env_name: string }>();
		expect(attachedBody.host).toBe("api.firecrawl.dev");
		expect(attachedBody.env_name).toBe("FIRECRAWL_API_KEY");
		expect(JSON.stringify(attachedBody).includes("fc-e2e-catalog-secret")).toBe(false);

		await testRequest(`/api/machine_vault/access-groups/${encodeURIComponent(name)}`, {
			method: "DELETE",
			token: webToken,
		});
	});
});
