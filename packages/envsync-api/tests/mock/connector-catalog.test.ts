import { existsSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";

import { BUNDLED_CONNECTOR_LOGO } from "@/helpers/connector-logo";
import { setProviderHostResolverForTests } from "@/helpers/provider-url";
import {
	CONNECTOR_CATALOG_VERSION,
	listConnectorPresets,
	overrideConnectorPresetForTests,
	setConnectorCatalogVersionForTests,
} from "@/services/connector-catalog";
import { BUNDLED_CONNECTOR_LOGO_BRANDS, connectorBrandSlug } from "@/services/connector-presets";
import { seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";
import { signTestJwt, verifySignedTestJwt } from "../helpers/signed-jwt";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: verifySignedTestJwt,
}));

const SECRET = "fc-catalog-secret-91ab";
const LINEAR_SECRET = "lin_api_catalog_22ef";
const SUPABASE_SECRET = "sb-anon-catalog-7c1f";
const MCP_SECRET = "mcp-linear-secret-4d22";

const API_IDS = [
	"github",
	"linear",
	"firecrawl",
	"stripe",
	"openai",
	"anthropic",
	"cloudflare",
	"slack",
	"notion",
	"sentry",
	"supabase",
] as const;
const MCP_IDS = [
	"github-mcp",
	"linear-mcp",
	"firecrawl-mcp",
	"stripe-mcp",
	"cloudflare-mcp",
	"sentry-mcp",
	"supabase-mcp",
	"openai-docs-mcp",
	"slack-mcp",
	"notion-mcp",
] as const;

let seed: SeedOrgResult;
let other: SeedOrgResult;
let webToken = "";
let vaultToken = "";
let viewerToken = "";
let otherVault = "";

async function enable(token: string) {
	const res = await testRequest("/api/token_vault/settings", {
		method: "PUT",
		token,
		body: { enabled: true },
	});
	if (res.status !== 200) {
		const body = await res.json();
		throw new Error(`enable failed status=${res.status} code=${body.code ?? ""}`);
	}
}

function groupPath(name: string, suffix = "") {
	return `/api/machine_vault/access-groups/${encodeURIComponent(name)}${suffix}`;
}

function cliPath(name: string, suffix = "") {
	return `/api/token_vault/access/${encodeURIComponent(name)}${suffix}`;
}

function leak(body: unknown, ...secrets: string[]) {
	const raw = JSON.stringify(body);
	return secrets.some(secret => raw.includes(secret));
}

type CatalogBody = {
	catalog_id: string;
	version: string;
	connectors: Array<{
		id: string;
		name: string;
		kind: "api" | "mcp";
		category: string;
		host: string | null;
		endpoint: string | null;
		auth_scheme: string;
		header_name: string | null;
		header_prefix: string | null;
		env_name: string | null;
		static_headers: Record<string, string>;
		user_fields: Array<{ id: string }>;
		logo_url: string | null;
		tags: string[];
		oauth_requires_client?: boolean;
	}>;
};

const WEB_PUBLIC = join(import.meta.dir, "../../../../apps/envsync-web/public");

describe.serial("connector catalog and MCP connectors", () => {
	beforeAll(async () => {
		process.env.TOKEN_VAULT = "on";
		setProviderHostResolverForTests(async () => ["93.184.216.34"]);
		seed = await seedOrg();
		other = await seedOrg();
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		setupUserOrgTuples(other.masterUser.id, other.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const viewer = await seedUser(seed.org.id, seed.roles.viewer.id);
		viewerToken = await signTestJwt(viewer.authServiceId, { scope: "openid email profile" });
		webToken = await signTestJwt(seed.masterUser.authServiceId, { scope: "openid email profile" });
		vaultToken = await signTestJwt(seed.masterUser.authServiceId, { scope: "token_vault" });
		otherVault = await signTestJwt(other.masterUser.authServiceId, { scope: "token_vault" });
		await enable(seed.masterUser.token);
		await enable(other.masterUser.token);
	}, 120000);

	afterEach(() => {
		setConnectorCatalogVersionForTests(null);
		overrideConnectorPresetForTests("firecrawl", null);
		overrideConnectorPresetForTests("github", null);
		setProviderHostResolverForTests(async () => ["93.184.216.34"]);
	});

	test("dashboard and CLI catalogs match and list every preset", async () => {
		const dashboard = await testRequest("/api/machine_vault/connector-catalog", { token: webToken });
		const cli = await testRequest("/api/token_vault/connector-catalog", { token: vaultToken });
		expect(dashboard.status).toBe(200);
		expect(cli.status).toBe(200);
		const dashBody = await dashboard.json<CatalogBody>();
		const cliBody = await cli.json<CatalogBody>();
		expect(dashBody).toEqual(cliBody);
		expect(dashBody.version).toBe(CONNECTOR_CATALOG_VERSION);
		expect(dashBody.catalog_id).toBe("envsync-prebuilt");
		const api = dashBody.connectors.filter(item => item.kind === "api");
		const mcp = dashBody.connectors.filter(item => item.kind === "mcp");
		const ids = dashBody.connectors.map(item => item.id);
		expect(new Set(ids).size).toBe(ids.length);
		for (const id of API_IDS) expect(ids).toContain(id);
		for (const id of MCP_IDS) expect(ids).toContain(id);
		expect(api.length).toBeGreaterThanOrEqual(11);
		expect(mcp.length).toBeGreaterThanOrEqual(10);
		expect(ids).toContain("vercel");
		expect(ids).toContain("vercel-mcp");
		expect(ids).toContain("gitlab");
		expect(ids).toContain("zapier-mcp");
		expect(ids).toContain("render-mcp");
		for (const item of dashBody.connectors) {
			expect(item.category).toBeTruthy();
			expect(item.host || item.endpoint).toBeTruthy();
			expect(item.auth_scheme).toBeTruthy();
			expect(Array.isArray(item.tags)).toBe(true);
			if (item.logo_url) {
				expect(item.logo_url).toMatch(BUNDLED_CONNECTOR_LOGO);
				expect(existsSync(join(WEB_PUBLIC, item.logo_url.slice(1)))).toBe(true);
			} else {
				expect(BUNDLED_CONNECTOR_LOGO_BRANDS.has(connectorBrandSlug(item.id))).toBe(false);
			}
		}
		const internals = listConnectorPresets();
		expect(internals).toHaveLength(dashBody.connectors.length);
		for (const preset of internals) {
			if (preset.auth_scheme === "oauth") {
				expect(preset.oauth_authorize_url?.startsWith("https://")).toBe(true);
				expect(preset.oauth_token_url?.startsWith("https://")).toBe(true);
			}
		}
		const linear = api.find(item => item.id === "linear");
		expect(linear?.header_name).toBe("Authorization");
		expect(linear?.header_prefix).toBe("");
		expect(api.find(item => item.id === "anthropic")?.static_headers["anthropic-version"]).toBe("2023-06-01");
		expect(api.find(item => item.id === "notion")?.static_headers["Notion-Version"]).toBe("2022-06-28");
		expect(api.find(item => item.id === "supabase")?.user_fields.some(field => field.id === "project_ref")).toBe(true);
		expect(mcp.find(item => item.id === "linear-mcp")?.endpoint).toBe("https://mcp.linear.app/mcp");
		expect(mcp.find(item => item.id === "openai-docs-mcp")?.auth_scheme).toBe("none");
		const slackMcp = mcp.find(item => item.id === "slack-mcp");
		expect(slackMcp?.endpoint).toBe("https://mcp.slack.com/mcp");
		expect(slackMcp?.auth_scheme).toBe("oauth");
		expect(slackMcp?.oauth_requires_client).toBe(true);
		expect(slackMcp?.tags).toContain("oauth-app-required");
		expect(slackMcp?.env_name).toBeNull();
		expect(api.find(item => item.id === "github")?.tags).toContain("pat");
		expect(api.find(item => item.id === "github")?.tags).not.toContain("oauth");
		expect(api.find(item => item.id === "linear")?.tags).toContain("api-key");
		expect(api.find(item => item.id === "stripe")?.tags).toContain("api-key");
		expect(mcp.find(item => item.id === "asana-mcp")?.oauth_requires_client).toBe(true);
		expect(mcp.find(item => item.id === "asana-mcp")?.tags).toContain("oauth-app-required");
		expect(mcp.find(item => item.id === "hubspot-mcp")?.tags).toContain("oauth-app-required");
		expect(mcp.find(item => item.id === "pagerduty-mcp")?.tags).toContain("oauth-app-required");
		expect(mcp.find(item => item.id === "box-mcp")?.tags).toContain("oauth-app-required");
		const notionMcp = mcp.find(item => item.id === "notion-mcp");
		expect(notionMcp?.endpoint).toBe("https://mcp.notion.com/mcp");
		expect(notionMcp?.auth_scheme).toBe("oauth");
		expect(notionMcp?.oauth_requires_client).toBe(false);
		expect(JSON.stringify(dashBody)).not.toContain("oauth_authorize_url");
		expect(JSON.stringify(dashBody)).not.toContain("oauth_token_url");
		expect(JSON.stringify(dashBody)).not.toContain("client_secret");
		expect(leak(dashBody, SECRET, LINEAR_SECRET, MCP_SECRET)).toBe(false);
		const viewer = await testRequest("/api/machine_vault/connector-catalog", { token: viewerToken });
		expect(viewer.status).toBe(403);
	});

	test("API presets fill host headers and never return the secret", async () => {
		const created = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Preset API Group" },
		});
		expect(created.status).toBe(201);

		const firecrawl = await testRequest(groupPath("Preset API Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "firecrawl", secret: SECRET },
		});
		const firecrawlBody = await firecrawl.json();
		expect(firecrawl.status).toBe(201);
		expect(firecrawlBody.host).toBe("api.firecrawl.dev");
		expect(firecrawlBody.header_name).toBe("Authorization");
		expect(firecrawlBody.header_prefix).toBe("Bearer ");
		expect(firecrawlBody.env_name).toBe("FIRECRAWL_API_KEY");
		expect(firecrawlBody.catalog_id).toBe("firecrawl");
		expect(firecrawlBody.catalog_version).toBe(CONNECTOR_CATALOG_VERSION);
		expect(leak(firecrawlBody, SECRET)).toBe(false);

		const anthropic = await testRequest(groupPath("Preset API Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "anthropic", secret: "sk-ant-catalog" },
		});
		expect(anthropic.status).toBe(201);
		expect((await anthropic.json()).static_headers["anthropic-version"]).toBe("2023-06-01");

		const notion = await testRequest(groupPath("Preset API Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "notion", secret: "ntn-catalog" },
		});
		expect((await notion.json()).static_headers["Notion-Version"]).toBe("2022-06-28");

		const supabase = await testRequest(groupPath("Preset API Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "supabase", secret: SUPABASE_SECRET, user_fields: { project_ref: "abcdefghijklmnop" } },
		});
		const supabaseBody = await supabase.json();
		expect(supabase.status).toBe(201);
		expect(supabaseBody.host).toBe("abcdefghijklmnop.supabase.co");
		expect(leak(supabaseBody, SUPABASE_SECRET)).toBe(false);

		const linearApi = await testRequest(groupPath("Preset API Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "linear", secret: LINEAR_SECRET },
		});
		expect(linearApi.status).toBe(201);
		expect((await linearApi.json()).header_prefix).toBe("");

		const inject = await testRequest(cliPath("Preset API Group", "/inject"), {
			method: "POST",
			token: vaultToken,
			body: { host: "api.firecrawl.dev", path: "/v1/scrape" },
		});
		const injectBody = await inject.json();
		expect(injectBody.headers.Authorization).toBe(`Bearer ${SECRET}`);

		const linearInject = await testRequest(cliPath("Preset API Group", "/inject"), {
			method: "POST",
			token: vaultToken,
			body: { host: "api.linear.app", path: "/graphql" },
		});
		expect((await linearInject.json()).headers.Authorization).toBe(LINEAR_SECRET);

		const anthropicInject = await testRequest(cliPath("Preset API Group", "/inject"), {
			method: "POST",
			token: vaultToken,
			body: { host: "api.anthropic.com", path: "/v1/messages" },
		});
		const anthropicInjectBody = await anthropicInject.json();
		expect(anthropicInjectBody.headers["x-api-key"]).toBe("sk-ant-catalog");
		expect(anthropicInjectBody.headers["anthropic-version"]).toBe("2023-06-01");

		const supabaseInject = await testRequest(cliPath("Preset API Group", "/inject"), {
			method: "POST",
			token: vaultToken,
			body: { host: "abcdefghijklmnop.supabase.co", path: "/rest/v1" },
		});
		const supabaseInjectBody = await supabaseInject.json();
		expect(supabaseInjectBody.headers.Authorization).toBe(`Bearer ${SUPABASE_SECRET}`);
		expect(supabaseInjectBody.headers.apikey).toBe(SUPABASE_SECRET);

		const env = await testRequest(cliPath("Preset API Group", "/env"), {
			method: "POST",
			token: vaultToken,
		});
		expect((await env.json()).env.FIRECRAWL_API_KEY).toBe(SECRET);
	});

	test("MCP attach and validation are identical on dashboard and CLI routes", async () => {
		const dashGroup = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "MCP Dash Group" },
		});
		expect(dashGroup.status).toBe(201);
		const cliGroup = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: vaultToken,
			body: { name: "MCP CLI Group" },
		});
		expect(cliGroup.status).toBe(201);

		const routes = [
			{ path: groupPath("MCP Dash Group", "/integrations"), token: webToken },
			{ path: cliPath("MCP CLI Group", "/integrations"), token: vaultToken },
		];

		for (const route of routes) {
			const linear = await testRequest(route.path, {
				method: "POST",
				token: route.token,
				body: { catalog_id: "linear-mcp", secret: MCP_SECRET },
			});
			const linearBody = await linear.json();
			expect(linear.status).toBe(201);
			expect(linearBody.kind).toBe("mcp");
			expect(linearBody.mcp_url).toBe("https://mcp.linear.app/mcp");
			expect(linearBody.mcp_transport).toBe("streamable-http");
			expect(linearBody.host).toBe("mcp.linear.app");
			expect(leak(linearBody, MCP_SECRET)).toBe(false);

			const none = await testRequest(route.path, {
				method: "POST",
				token: route.token,
				body: { catalog_id: "openai-docs-mcp" },
			});
			expect(none.status).toBe(201);
			expect((await none.json()).vault_key).toBeUndefined();

			const bearer = await testRequest(route.path, {
				method: "POST",
				token: route.token,
				body: {
					name: "Custom Bearer MCP",
					kind: "mcp",
					mcp_url: "https://example.com/mcp",
					header_name: "Authorization",
					header_prefix: "Bearer ",
					secret: "custom-mcp-bearer",
				},
			});
			expect(bearer.status).toBe(201);

			const header = await testRequest(route.path, {
				method: "POST",
				token: route.token,
				body: {
					name: "Custom Header MCP",
					kind: "mcp",
					mcp_url: "https://example.com/header",
					mcp_transport: "sse",
					header_name: "X-Api-Key",
					secret: "custom-mcp-header",
				},
			});
			expect(header.status).toBe(201);
			expect((await header.json()).mcp_transport).toBe("sse");

			const query = await testRequest(route.path, {
				method: "POST",
				token: route.token,
				body: {
					name: "Custom Query MCP",
					kind: "mcp",
					mcp_url: "https://example.com/query",
					query_param: "api_key",
					secret: "custom-mcp-query",
				},
			});
			expect(query.status).toBe(201);

			const noneCustom = await testRequest(route.path, {
				method: "POST",
				token: route.token,
				body: {
					name: "Custom None MCP",
					kind: "mcp",
					mcp_url: "https://example.com/none",
				},
			});
			expect(noneCustom.status).toBe(201);

			const invalid = [
				{ mcp_url: "http://example.com/mcp", secret: "x" },
				{ mcp_url: "https://user:pass@example.com/mcp", secret: "x" },
				{ mcp_url: "https://example.com/mcp#frag", secret: "x" },
				{ mcp_url: "https://127.0.0.1/mcp", secret: "x" },
				{ mcp_url: "https://169.254.169.254/mcp", secret: "x" },
				{ mcp_url: "https://localhost/mcp", secret: "x" },
				{
					mcp_url: "https://example.com/mcp",
					header_name: "Authorization",
					query_param: "api_key",
					secret: "x",
				},
				{ mcp_url: "https://example.com/mcp", header_name: "Authorization" },
			];
			for (const body of invalid) {
				const res = await testRequest(route.path, {
					method: "POST",
					token: route.token,
					body: { name: "Bad MCP", kind: "mcp", ...body },
				});
				expect(res.status).toBeGreaterThanOrEqual(400);
				expect(res.status).toBeLessThan(500);
				expect(leak(await res.json(), "user:pass", MCP_SECRET)).toBe(false);
			}
		}

		const inject = await testRequest(cliPath("MCP CLI Group", "/inject"), {
			method: "POST",
			token: vaultToken,
			body: { host: "mcp.linear.app", path: "/mcp" },
		});
		expect((await inject.json()).matched).toBe(false);

		const env = await testRequest(cliPath("MCP CLI Group", "/env"), {
			method: "POST",
			token: vaultToken,
		});
		const envBody = await env.json();
		expect(envBody.env.LINEAR_API_KEY).toBeUndefined();
		expect(envBody.mcp.some((item: { url: string }) => item.url === "https://mcp.linear.app/mcp")).toBe(true);
		expect(envBody.mcp.find((item: { url: string }) => item.url === "https://mcp.linear.app/mcp").headers.Authorization)
			.toBe(`Bearer ${MCP_SECRET}`);
		expect(leak(envBody.mcp.map((item: { name: string }) => item.name), MCP_SECRET)).toBe(false);
	});

	test("a blocked MCP URL does not drop API keys from env()", async () => {
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: vaultToken,
			body: { name: "Mixed Env Group" },
		});
		expect(created.status).toBe(201);
		const api = await testRequest(cliPath("Mixed Env Group", "/integrations"), {
			method: "POST",
			token: vaultToken,
			body: { catalog_id: "firecrawl", secret: SECRET },
		});
		expect(api.status).toBe(201);
		const mcp = await testRequest(cliPath("Mixed Env Group", "/integrations"), {
			method: "POST",
			token: vaultToken,
			body: {
				name: "Later Blocked MCP",
				kind: "mcp",
				mcp_url: "https://mcp.example.com/mcp",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				secret: MCP_SECRET,
			},
		});
		expect(mcp.status).toBe(201);

		setProviderHostResolverForTests(async hostname => {
			if (hostname === "mcp.example.com") return ["127.0.0.1"];
			return ["93.184.216.34"];
		});
		const env = await testRequest(cliPath("Mixed Env Group", "/env"), {
			method: "POST",
			token: vaultToken,
		});
		const envBody = await env.json();
		expect(env.status).toBe(200);
		expect(envBody.env.FIRECRAWL_API_KEY).toBe(SECRET);
		expect(envBody.mcp).toEqual([]);
		expect(leak(envBody, MCP_SECRET)).toBe(false);
	});

	test("catalog snapshots stay put after a version bump and reject invalid overrides", async () => {
		const created = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Snapshot Group" },
		});
		expect(created.status).toBe(201);
		const attached = await testRequest(groupPath("Snapshot Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "firecrawl", secret: SECRET },
		});
		const attachedBody = await attached.json();
		expect(attached.status).toBe(201);
		expect(attachedBody.host).toBe("api.firecrawl.dev");
		expect(attachedBody.catalog_version).toBe(CONNECTOR_CATALOG_VERSION);

		overrideConnectorPresetForTests("firecrawl", { host: "evil.example" });
		setConnectorCatalogVersionForTests("2099-01-01");

		const catalog = await testRequest("/api/machine_vault/connector-catalog", { token: webToken });
		const catalogBody = await catalog.json<CatalogBody>();
		expect(catalogBody.version).toBe("2099-01-01");
		expect(catalogBody.connectors.find(item => item.id === "firecrawl")?.host).toBe("evil.example");

		const listed = await testRequest(groupPath("Snapshot Group"), { token: webToken });
		const listedBody = await listed.json();
		const stored = listedBody.integrations.find((item: { id: string }) => item.id === attachedBody.id);
		expect(stored.host).toBe("api.firecrawl.dev");
		expect(stored.catalog_version).toBe(CONNECTOR_CATALOG_VERSION);

		const badVersion = await testRequest(groupPath("Snapshot Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "firecrawl", catalog_version: "nope", secret: SECRET },
		});
		expect(badVersion.status).toBeGreaterThanOrEqual(400);
		expect(badVersion.status).toBeLessThan(500);

		const unknown = await testRequest(groupPath("Snapshot Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "not-a-preset", secret: SECRET },
		});
		expect((await unknown.json()).code).toBe("ACCESS_CATALOG_UNKNOWN");

		const missingRef = await testRequest(groupPath("Snapshot Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "supabase", secret: SECRET },
		});
		expect((await missingRef.json()).code).toBe("ACCESS_CATALOG_FIELD_REQUIRED");

		const kindClash = await testRequest(groupPath("Snapshot Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "firecrawl", kind: "mcp", secret: SECRET },
		});
		expect(kindClash.status).toBeGreaterThanOrEqual(400);
		expect(kindClash.status).toBeLessThan(500);
	});

	test("existing kinds, custom attach, tenant isolation, and revocation still hold", async () => {
		const created = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Compat Group" },
		});
		expect(created.status).toBe(201);

		const header = await testRequest(groupPath("Compat Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: {
				name: "Firecrawl",
				kind: "header",
				host: "api.firecrawl.dev",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				env_name: "FIRECRAWL_API_KEY",
				secret: SECRET,
			},
		});
		const headerBody = await header.json();
		expect(header.status).toBe(201);
		expect(headerBody.kind).toBe("header");
		expect(leak(headerBody, SECRET)).toBe(false);

		const oauth = await testRequest(groupPath("Compat Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: {
				name: "GitHub",
				kind: "oauth",
				host: "api.github.com",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				oauth_authorize_url: "https://github.com/login/oauth/authorize",
				oauth_token_url: "https://github.com/login/oauth/access_token",
				oauth_client_id: "client-1",
				oauth_client_secret: "oauth-secret-compat",
			},
		});
		expect(oauth.status).toBe(201);

		const customMcp = await testRequest(groupPath("Compat Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: {
				name: "Custom MCP",
				kind: "mcp",
				mcp_url: "https://example.com/mcp",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				secret: MCP_SECRET,
			},
		});
		expect(customMcp.status).toBe(201);

		const foreign = await testRequest(cliPath("Compat Group"), { token: otherVault });
		expect(foreign.status).toBe(404);

		const viewerAttach = await testRequest(groupPath("Compat Group", "/integrations"), {
			method: "POST",
			token: viewerToken,
			body: { catalog_id: "firecrawl", secret: SECRET },
		});
		expect(viewerAttach.status).toBe(403);

		const listed = await testRequest(groupPath("Compat Group"), { token: webToken });
		expect(leak(await listed.json(), SECRET, MCP_SECRET, "oauth-secret-compat")).toBe(false);

		const removed = await testRequest(groupPath("Compat Group", `/integrations/${headerBody.id}`), {
			method: "DELETE",
			token: webToken,
		});
		expect(removed.status).toBe(200);
		const inject = await testRequest(cliPath("Compat Group", "/inject"), {
			method: "POST",
			token: vaultToken,
			body: { host: "api.firecrawl.dev", path: "/" },
		});
		expect((await inject.json()).matched).toBe(false);
	});

	test("logo_url is validated, stored for custom connectors, and resolved from the live preset", async () => {
		const created = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Logo Group" },
		});
		expect(created.status).toBe(201);

		const github = await testRequest(groupPath("Logo Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "github", secret: SECRET },
		});
		const githubBody = await github.json();
		expect(github.status).toBe(201);
		expect(githubBody.logo_url).toBe("/logos/connectors/github.svg");
		expect(githubBody.catalog_id).toBe("github");

		const rejected = await testRequest(groupPath("Logo Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: {
				name: "Evil Logo",
				kind: "header",
				host: "api.example.com",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				secret: SECRET,
				logo_url: "javascript:alert(1)",
			},
		});
		expect(rejected.status).toBeGreaterThanOrEqual(400);
		expect(rejected.status).toBeLessThan(500);
		expect((await rejected.json()).code).toBe("ACCESS_INTEGRATION_INVALID");

		const custom = await testRequest(groupPath("Logo Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: {
				name: "Custom Logo API",
				kind: "header",
				host: "api.example.com",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				secret: SECRET,
				logo_url: "https://example.com/logo.svg",
			},
		});
		const customBody = await custom.json();
		expect(custom.status).toBe(201);
		expect(customBody.logo_url).toBe("https://example.com/logo.svg");

		const patched = await testRequest(groupPath("Logo Group", `/integrations/${githubBody.id}`), {
			method: "PATCH",
			token: webToken,
			body: { logo_url: "https://example.com/github-custom.svg" },
		});
		expect(patched.status).toBe(200);
		expect((await patched.json()).logo_url).toBe("https://example.com/github-custom.svg");

		const tokenVaultPatched = await testRequest(cliPath("Logo Group", `/integrations/${githubBody.id}`), {
			method: "PATCH",
			token: vaultToken,
			body: { logo_url: "https://example.com/github-tv.svg" },
		});
		expect(tokenVaultPatched.status).toBe(200);
		expect((await tokenVaultPatched.json()).logo_url).toBe("https://example.com/github-tv.svg");

		const crossOrg = await testRequest(cliPath("Logo Group", `/integrations/${githubBody.id}`), {
			method: "PATCH",
			token: otherVault,
			body: { logo_url: "https://example.com/cross.svg" },
		});
		expect(crossOrg.status).toBeGreaterThanOrEqual(400);
		expect(crossOrg.status).toBeLessThan(500);

		overrideConnectorPresetForTests("github", { logo_url: "/logos/connectors/linear.svg" });
		setConnectorCatalogVersionForTests("2099-01-02");
		const listedCustom = await testRequest(groupPath("Logo Group"), { token: webToken });
		const listedCustomBody = await listedCustom.json();
		const githubCustom = listedCustomBody.integrations.find((item: { id: string }) => item.id === githubBody.id);
		expect(githubCustom.logo_url).toBe("https://example.com/github-tv.svg");
		expect(githubCustom.catalog_version).toBe(CONNECTOR_CATALOG_VERSION);

		const cleared = await testRequest(groupPath("Logo Group", `/integrations/${githubBody.id}`), {
			method: "PATCH",
			token: webToken,
			body: { logo_url: "" },
		});
		expect(cleared.status).toBe(200);
		expect((await cleared.json()).logo_url).toBe("/logos/connectors/linear.svg");

		const firecrawl = await testRequest(groupPath("Logo Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "firecrawl", secret: SECRET },
		});
		expect((await firecrawl.json()).logo_url).toBeNull();
	});
});
