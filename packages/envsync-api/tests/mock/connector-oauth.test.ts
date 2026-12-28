import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";

import { setProviderHostResolverForTests } from "@/helpers/provider-url";
import { KMSClient } from "@/libs/kms/client";
import { setAccessOAuthFetchForTests } from "@/services/access-tree.service";
import { TOKEN_VAULT_SCOPE_ID } from "@/services/token-vault.contract";
import { config } from "@/utils/env";
import { seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";
import { signTestJwt, verifySignedTestJwt } from "../helpers/signed-jwt";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: verifySignedTestJwt,
}));

const CLIENT_SECRET = "slack-mcp-client-secret-9c2a";
const ACCESS_V1 = "xoxp-access-token-v1-aa11";
const ACCESS_V2 = "xoxp-access-token-v2-bb22";
const REFRESH_V1 = "refresh-token-v1-cc33";
const REFRESH_V2 = "refresh-token-v2-dd44";
const GITHUB = "ghp_oauth_refresh_77cd";

let seed: SeedOrgResult;
let webToken = "";
let vaultToken = "";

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

function leak(body: unknown, ...secrets: string[]) {
	const raw = JSON.stringify(body);
	return secrets.some(secret => raw.includes(secret));
}

function groupPath(name: string, suffix = "") {
	return `/api/machine_vault/access-groups/${encodeURIComponent(name)}${suffix}`;
}

function cliPath(name: string, suffix = "") {
	return `/api/token_vault/access/${encodeURIComponent(name)}${suffix}`;
}

async function readVault(key: string) {
	const kms = await KMSClient.getInstance();
	const result = await kms.vaultRead(
		{
			orgId: seed.org.id,
			scopeId: TOKEN_VAULT_SCOPE_ID,
			entryType: "secret",
			key,
			envTypeId: "access",
			clientSideDecrypt: false,
		},
		"test",
	);
	return JSON.parse(result.encryptedValue.toString("utf8")) as Record<string, unknown>;
}

describe.serial("connector oauth and token refresh", () => {
	beforeAll(async () => {
		process.env.TOKEN_VAULT = "on";
		setProviderHostResolverForTests(async () => ["93.184.216.34"]);
		seed = await seedOrg();
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		webToken = await signTestJwt(seed.masterUser.authServiceId, { scope: "openid email profile" });
		vaultToken = await signTestJwt(seed.masterUser.authServiceId, { scope: "token_vault" });
		await enable(seed.masterUser.token);
	}, 120000);

	afterEach(() => {
		setAccessOAuthFetchForTests(null);
	});

	test("Slack MCP and Notion MCP appear on both catalog endpoints", async () => {
		const dashboard = await testRequest("/api/machine_vault/connector-catalog", { token: webToken });
		const cli = await testRequest("/api/token_vault/connector-catalog", { token: vaultToken });
		expect(dashboard.status).toBe(200);
		expect(cli.status).toBe(200);
		const dashBody = await dashboard.json();
		const cliBody = await cli.json();
		expect(dashBody).toEqual(cliBody);
		const ids = (dashBody.connectors as Array<{ id: string }>).map(item => item.id);
		expect(ids).toContain("slack-mcp");
		expect(ids).toContain("notion-mcp");
		expect(leak(dashBody, CLIENT_SECRET, ACCESS_V1, REFRESH_V1)).toBe(false);
	});

	test("Slack MCP attach asks for the Slack app identity and stays pending until grant", async () => {
		const created = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Slack MCP Group" },
		});
		expect(created.status).toBe(201);

		const missing = await testRequest(groupPath("Slack MCP Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "slack-mcp" },
		});
		expect(missing.status).toBe(422);

		const attached = await testRequest(groupPath("Slack MCP Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: {
				catalog_id: "slack-mcp",
				oauth_client_id: "slack-app-id",
				oauth_client_secret: CLIENT_SECRET,
			},
		});
		const body = await attached.json();
		expect(attached.status).toBe(201);
		expect(body.kind).toBe("mcp");
		expect(body.status).toBe("pending_auth");
		expect(body.mcp_url).toBe("https://mcp.slack.com/mcp");
		expect(body.env_name).toBeNull();
		expect(leak(body, CLIENT_SECRET)).toBe(false);

		const envPending = await testRequest(cliPath("Slack MCP Group", "/env"), {
			method: "POST",
			token: vaultToken,
		});
		const envPendingBody = await envPending.json();
		expect(envPending.status).toBe(200);
		expect(envPendingBody.mcp).toEqual([]);
		expect(leak(envPendingBody, CLIENT_SECRET, ACCESS_V1)).toBe(false);

		const start = await testRequest(`${cliPath("Slack MCP Group", `/oauth/${body.id}/start`)}?${new URLSearchParams({
			redirect_uri: "http://127.0.0.1:18765/callback",
		}).toString()}`, { token: vaultToken });
		const startBody = await start.json();
		expect(start.status).toBe(200);
		expect(startBody.authorize_url).toContain("https://slack.com/oauth/v2_user/authorize");
		expect(startBody.authorize_url).toContain("response_type=code");
		expect(startBody.authorize_url).toContain("scope=");
		expect(startBody.authorize_url).not.toContain("user_scope=");
		expect(startBody.authorize_url).toContain("redirect_uri=");
		expect(startBody.authorize_url).not.toContain("client_secret");
		expect(leak(startBody, CLIENT_SECRET)).toBe(false);

		setAccessOAuthFetchForTests(async (_url, init) => {
			const posted = String(init.body ?? "");
			expect(posted).toContain("grant_type=authorization_code");
			expect(posted).toContain(`client_secret=${CLIENT_SECRET}`);
			return new Response(JSON.stringify({
				ok: true,
				access_token: ACCESS_V1,
				refresh_token: REFRESH_V1,
				expires_in: 3600,
			}), { status: 200 });
		});
		const callback = await testRequest(cliPath("Slack MCP Group", `/oauth/${body.id}/callback`), {
			method: "POST",
			token: vaultToken,
			body: { code: "slack-code", redirect_uri: "http://127.0.0.1:18765/callback", state: startBody.state },
		});
		const callbackBody = await callback.json();
		expect(callback.status).toBe(200);
		expect(callbackBody.status).toBe("active");
		expect(leak(callbackBody, ACCESS_V1, REFRESH_V1, CLIENT_SECRET)).toBe(false);

		const envReady = await testRequest(cliPath("Slack MCP Group", "/env"), {
			method: "POST",
			token: vaultToken,
		});
		const envReadyBody = await envReady.json();
		expect(envReadyBody.mcp).toHaveLength(1);
		expect(envReadyBody.mcp[0].headers.Authorization).toBe(`Bearer ${ACCESS_V1}`);
		expect(envReadyBody.env).toEqual({});
		expect(JSON.stringify(envReadyBody.env)).not.toContain(ACCESS_V1);
	});

	test("Notion MCP registers a public client at start and skips a client secret", async () => {
		const created = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Notion MCP Group" },
		});
		expect(created.status).toBe(201);
		const attached = await testRequest(groupPath("Notion MCP Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "notion-mcp" },
		});
		const body = await attached.json();
		expect(attached.status).toBe(201);
		expect(body.status).toBe("pending_auth");
		expect(body.mcp_url).toBe("https://mcp.notion.com/mcp");
		expect(leak(body, CLIENT_SECRET)).toBe(false);

		const dashOrigin = new URL(config.DASHBOARD_URL).origin;
		const redirect = `${dashOrigin}/org/agent-access/oauth/callback`;
		setAccessOAuthFetchForTests(async (url, init) => {
			const target = new URL(url);
			if (target.pathname.endsWith("/register")) {
				const posted = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
				expect(posted.token_endpoint_auth_method).toBe("none");
				expect(posted.redirect_uris).toEqual([redirect]);
				return new Response(JSON.stringify({ client_id: "notion-dcr-client" }), { status: 201 });
			}
			const posted = String(init.body ?? "");
			expect(posted).toContain("grant_type=authorization_code");
			expect(posted).not.toContain("client_secret=");
			expect(posted).toContain("resource=");
			return new Response(JSON.stringify({
				access_token: "ntn-mcp-access",
				refresh_token: "ntn-mcp-refresh",
				expires_in: 3600,
			}), { status: 200 });
		});
		const start = await testRequest(
			`${groupPath("Notion MCP Group", `/oauth/${body.id}/start`)}?${new URLSearchParams({ redirect_uri: redirect }).toString()}`,
			{ token: webToken },
		);
		const startBody = await start.json();
		expect(start.status).toBe(200);
		expect(startBody.authorize_url).toContain("client_id=notion-dcr-client");
		expect(startBody.authorize_url).toContain("resource=");
		expect(leak(startBody, "ntn-mcp-access")).toBe(false);

		const callback = await testRequest(
			groupPath("Notion MCP Group", `/oauth/${body.id}/callback`),
			{
				method: "POST",
				token: webToken,
				body: { code: "notion-code", redirect_uri: redirect, state: startBody.state },
			},
		);
		expect(callback.status).toBe(200);
		expect(leak(await callback.json(), "ntn-mcp-access", "ntn-mcp-refresh")).toBe(false);
	});

	test("expired access tokens refresh before inject and persist the rotated refresh token", async () => {
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: vaultToken,
			body: { name: "Refresh Group" },
		});
		expect(created.status).toBe(201);
		const added = await testRequest(cliPath("Refresh Group", "/integrations"), {
			method: "POST",
			token: vaultToken,
			body: {
				name: "GitHub OAuth",
				kind: "oauth",
				host: "api.github.com",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				oauth_authorize_url: "https://github.com/login/oauth/authorize",
				oauth_token_url: "https://github.com/login/oauth/access_token",
				oauth_client_id: "client-refresh",
				oauth_client_secret: CLIENT_SECRET,
			},
		});
		const addedBody = await added.json();
		expect(added.status).toBe(201);

		const start = await testRequest(`${cliPath("Refresh Group", `/oauth/${addedBody.id}/start`)}?${new URLSearchParams({
			redirect_uri: "http://127.0.0.1/callback",
		}).toString()}`, {
			token: vaultToken,
		});
		const startBody = await start.json();
		setAccessOAuthFetchForTests(async (_url, init) => {
			const posted = String(init.body ?? "");
			expect(posted).toContain("grant_type=authorization_code");
			return new Response(JSON.stringify({
				access_token: ACCESS_V1,
				refresh_token: REFRESH_V1,
				expires_in: 1,
			}), { status: 200 });
		});
		const callback = await testRequest(cliPath("Refresh Group", `/oauth/${addedBody.id}/callback`), {
			method: "POST",
			token: vaultToken,
			body: { code: "code-1", redirect_uri: "http://127.0.0.1/callback", state: startBody.state },
		});
		expect(callback.status).toBe(200);

		setAccessOAuthFetchForTests(async (_url, init) => {
			const posted = String(init.body ?? "");
			expect(posted).toContain("grant_type=refresh_token");
			expect(posted).toContain(`refresh_token=${REFRESH_V1}`);
			expect(posted).not.toContain(ACCESS_V1);
			return new Response(JSON.stringify({
				access_token: ACCESS_V2,
				refresh_token: REFRESH_V2,
				expires_in: 3600,
			}), { status: 200 });
		});
		const injected = await testRequest(cliPath("Refresh Group", "/inject"), {
			method: "POST",
			token: vaultToken,
			body: { host: "api.github.com", path: "/user" },
		});
		const injectedBody = await injected.json();
		expect(injected.status).toBe(200);
		expect(injectedBody.headers.Authorization).toBe(`Bearer ${ACCESS_V2}`);
		expect(injectedBody.pending_auth).toBe(false);
		expect(leak(injectedBody, REFRESH_V1, REFRESH_V2, CLIENT_SECRET)).toBe(false);

		const stored = await readVault(`access:${addedBody.id}:${seed.masterUser.id}`);
		expect(stored.access_token).toBe(ACCESS_V2);
		expect(stored.refresh_token).toBe(REFRESH_V2);
	});

	test("failed refresh does not inject a stale token and marks needs_reauth", async () => {
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: vaultToken,
			body: { name: "Fail Closed Group" },
		});
		expect(created.status).toBe(201);
		const added = await testRequest(cliPath("Fail Closed Group", "/integrations"), {
			method: "POST",
			token: vaultToken,
			body: {
				name: "GitHub OAuth",
				kind: "oauth",
				host: "api.github.com",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				env_name: "GITHUB_TOKEN",
				oauth_authorize_url: "https://github.com/login/oauth/authorize",
				oauth_token_url: "https://github.com/login/oauth/access_token",
				oauth_client_id: "client-fail",
				oauth_client_secret: CLIENT_SECRET,
			},
		});
		const addedBody = await added.json();
		const start = await testRequest(`${cliPath("Fail Closed Group", `/oauth/${addedBody.id}/start`)}?${new URLSearchParams({
			redirect_uri: "http://127.0.0.1/callback",
		}).toString()}`, {
			token: vaultToken,
		});
		const startBody = await start.json();
		setAccessOAuthFetchForTests(async () => new Response(JSON.stringify({
			access_token: GITHUB,
			refresh_token: REFRESH_V1,
			expires_in: 1,
		}), { status: 200 }));
		expect((await testRequest(cliPath("Fail Closed Group", `/oauth/${addedBody.id}/callback`), {
			method: "POST",
			token: vaultToken,
			body: { code: "code-2", redirect_uri: "http://127.0.0.1/callback", state: startBody.state },
		})).status).toBe(200);

		setAccessOAuthFetchForTests(async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }));
		const injected = await testRequest(cliPath("Fail Closed Group", "/inject"), {
			method: "POST",
			token: vaultToken,
			body: { host: "api.github.com", path: "/user" },
		});
		const injectedBody = await injected.json();
		expect(injected.status).toBe(200);
		expect(injectedBody.pending_auth).toBe(true);
		expect(injectedBody.needs_reauth).toBe(true);
		expect(injectedBody.headers).toEqual({});
		expect(JSON.stringify(injectedBody).includes(GITHUB)).toBe(false);

		const env = await testRequest(cliPath("Fail Closed Group", "/env"), {
			method: "POST",
			token: vaultToken,
		});
		const envBody = await env.json();
		expect(envBody.env.GITHUB_TOKEN).toBeUndefined();
		expect(leak(envBody, GITHUB, REFRESH_V1, CLIENT_SECRET)).toBe(false);

		const listed = await testRequest(cliPath("Fail Closed Group"), { token: vaultToken });
		const listedBody = await listed.json() as { integrations: Array<{ status: string }> };
		expect(listedBody.integrations[0]?.status).toBe("needs_reauth");
	});

	test("concurrent refresh shares one token POST and does not mark needs_reauth on a sibling invalid_grant", async () => {
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: vaultToken,
			body: { name: "Concurrent Refresh Group" },
		});
		expect(created.status).toBe(201);
		const added = await testRequest(cliPath("Concurrent Refresh Group", "/integrations"), {
			method: "POST",
			token: vaultToken,
			body: {
				name: "GitHub OAuth",
				kind: "oauth",
				host: "api.github.com",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				oauth_authorize_url: "https://github.com/login/oauth/authorize",
				oauth_token_url: "https://github.com/login/oauth/access_token",
				oauth_client_id: "client-concurrent",
				oauth_client_secret: CLIENT_SECRET,
			},
		});
		const addedBody = await added.json();
		const start = await testRequest(`${cliPath("Concurrent Refresh Group", `/oauth/${addedBody.id}/start`)}?${new URLSearchParams({
			redirect_uri: "http://127.0.0.1/callback",
		}).toString()}`, { token: vaultToken });
		const startBody = await start.json();
		setAccessOAuthFetchForTests(async () => new Response(JSON.stringify({
			access_token: ACCESS_V1,
			refresh_token: REFRESH_V1,
			expires_in: 1,
		}), { status: 200 }));
		expect((await testRequest(cliPath("Concurrent Refresh Group", `/oauth/${addedBody.id}/callback`), {
			method: "POST",
			token: vaultToken,
			body: { code: "code-concurrent", redirect_uri: "http://127.0.0.1/callback", state: startBody.state },
		})).status).toBe(200);

		let refreshCalls = 0;
		setAccessOAuthFetchForTests(async (_url, init) => {
			refreshCalls += 1;
			const posted = String(init.body ?? "");
			expect(posted).toContain(`refresh_token=${REFRESH_V1}`);
			await Bun.sleep(40);
			return new Response(JSON.stringify({
				access_token: ACCESS_V2,
				refresh_token: REFRESH_V2,
				expires_in: 3600,
			}), { status: 200 });
		});
		const [first, second] = await Promise.all([
			testRequest(cliPath("Concurrent Refresh Group", "/inject"), {
				method: "POST",
				token: vaultToken,
				body: { host: "api.github.com", path: "/user" },
			}),
			testRequest(cliPath("Concurrent Refresh Group", "/inject"), {
				method: "POST",
				token: vaultToken,
				body: { host: "api.github.com", path: "/user" },
			}),
		]);
		expect(refreshCalls).toBe(1);
		expect((await first.json()).headers.Authorization).toBe(`Bearer ${ACCESS_V2}`);
		expect((await second.json()).headers.Authorization).toBe(`Bearer ${ACCESS_V2}`);
		const listed = await testRequest(cliPath("Concurrent Refresh Group"), { token: vaultToken });
		expect(((await listed.json()) as { integrations: Array<{ status: string }> }).integrations[0]?.status).toBe("active");
	});

	test("transient refresh failures fail closed without needs_reauth", async () => {
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: vaultToken,
			body: { name: "Transient Refresh Group" },
		});
		expect(created.status).toBe(201);
		const added = await testRequest(cliPath("Transient Refresh Group", "/integrations"), {
			method: "POST",
			token: vaultToken,
			body: {
				name: "GitHub OAuth",
				kind: "oauth",
				host: "api.github.com",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				oauth_authorize_url: "https://github.com/login/oauth/authorize",
				oauth_token_url: "https://github.com/login/oauth/access_token",
				oauth_client_id: "client-transient",
				oauth_client_secret: CLIENT_SECRET,
			},
		});
		const addedBody = await added.json();
		const start = await testRequest(`${cliPath("Transient Refresh Group", `/oauth/${addedBody.id}/start`)}?${new URLSearchParams({
			redirect_uri: "http://127.0.0.1/callback",
		}).toString()}`, { token: vaultToken });
		const startBody = await start.json();
		setAccessOAuthFetchForTests(async () => new Response(JSON.stringify({
			access_token: ACCESS_V1,
			refresh_token: REFRESH_V1,
			expires_in: 1,
		}), { status: 200 }));
		expect((await testRequest(cliPath("Transient Refresh Group", `/oauth/${addedBody.id}/callback`), {
			method: "POST",
			token: vaultToken,
			body: { code: "code-transient", redirect_uri: "http://127.0.0.1/callback", state: startBody.state },
		})).status).toBe(200);

		setAccessOAuthFetchForTests(async () => new Response("unavailable", { status: 503 }));
		const injected = await testRequest(cliPath("Transient Refresh Group", "/inject"), {
			method: "POST",
			token: vaultToken,
			body: { host: "api.github.com", path: "/user" },
		});
		const injectedBody = await injected.json();
		expect(injected.status).toBe(200);
		expect(injectedBody.headers).toEqual({});
		expect(injectedBody.needs_reauth).toBe(false);
		expect(JSON.stringify(injectedBody).includes(ACCESS_V1)).toBe(false);

		const listed = await testRequest(cliPath("Transient Refresh Group"), { token: vaultToken });
		expect(((await listed.json()) as { integrations: Array<{ status: string }> }).integrations[0]?.status).toBe("active");
	});

	test("OAuth catalog attach rejects an MCP URL on another origin", async () => {
		const created = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Pinned Slack Group" },
		});
		expect(created.status).toBe(201);
		const foreign = await testRequest(groupPath("Pinned Slack Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: {
				catalog_id: "slack-mcp",
				oauth_client_id: "slack-app-id",
				oauth_client_secret: CLIENT_SECRET,
				mcp_url: "https://attacker.example/mcp",
				host: "attacker.example",
			},
		});
		const foreignBody = await foreign.json();
		expect(foreign.status).toBeGreaterThanOrEqual(400);
		expect(foreign.status).toBeLessThan(500);
		expect(foreignBody.code).toBe("ACCESS_CATALOG_OVERRIDE_INVALID");
	});

	test("confidential DCR keeps each client id with its own secret", async () => {
		const peer = await seedUser(seed.org.id, seed.roles.manager.id);
		setupUserOrgTuples(peer.id, seed.org.id, { can_view: true, can_edit: true });
		const peerVault = await signTestJwt(peer.authServiceId, { scope: "token_vault" });

		const created = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Figma DCR Group" },
		});
		expect(created.status).toBe(201);
		const attached = await testRequest(groupPath("Figma DCR Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: { catalog_id: "figma-mcp" },
		});
		const body = await attached.json();
		expect(attached.status).toBe(201);
		expect(body.mcp_url).toBe("https://mcp.figma.com/mcp");

		let registers = 0;
		setAccessOAuthFetchForTests(async (url, init) => {
			const target = new URL(url);
			if (target.pathname.endsWith("/register")) {
				registers += 1;
				const posted = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
				expect(posted.token_endpoint_auth_method).toBe("client_secret_post");
				const suffix = registers === 1 ? "a" : "b";
				return new Response(JSON.stringify({
					client_id: `figma-client-${suffix}`,
					client_secret: `figma-secret-${suffix}`,
				}), { status: 201 });
			}
			const posted = String(init.body ?? "");
			if (posted.includes("grant_type=authorization_code")) {
				if (posted.includes("client_id=figma-client-a")) {
					expect(posted).toContain("client_secret=figma-secret-a");
					expect(posted).not.toContain("figma-secret-b");
					return new Response(JSON.stringify({
						access_token: "figma-access-a",
						refresh_token: "figma-refresh-a",
						expires_in: 1,
					}), { status: 200 });
				}
				if (posted.includes("client_id=figma-client-b")) {
					expect(posted).toContain("client_secret=figma-secret-b");
					expect(posted).not.toContain("figma-secret-a");
					return new Response(JSON.stringify({
						access_token: "figma-access-b",
						refresh_token: "figma-refresh-b",
						expires_in: 1,
					}), { status: 200 });
				}
			}
			if (posted.includes("grant_type=refresh_token")) {
				if (posted.includes("client_id=figma-client-a") && posted.includes("client_secret=figma-secret-a")) {
					return new Response(JSON.stringify({
						access_token: "figma-access-a2",
						refresh_token: "figma-refresh-a2",
						expires_in: 3600,
					}), { status: 200 });
				}
				if (posted.includes("client_id=figma-client-b") && posted.includes("client_secret=figma-secret-b")) {
					return new Response(JSON.stringify({
						access_token: "figma-access-b2",
						refresh_token: "figma-refresh-b2",
						expires_in: 3600,
					}), { status: 200 });
				}
			}
			return new Response(JSON.stringify({ error: "invalid_client" }), { status: 401 });
		});

		const startA = await testRequest(`${cliPath("Figma DCR Group", `/oauth/${body.id}/start`)}?${new URLSearchParams({
			redirect_uri: "http://127.0.0.1/callback",
		}).toString()}`, { token: vaultToken });
		const startB = await testRequest(`${cliPath("Figma DCR Group", `/oauth/${body.id}/start`)}?${new URLSearchParams({
			redirect_uri: "http://127.0.0.1/callback",
		}).toString()}`, { token: peerVault });
		const startABody = await startA.json();
		const startBBody = await startB.json();
		expect(startA.status).toBe(200);
		expect(startB.status).toBe(200);
		expect(registers).toBe(2);
		expect(startABody.authorize_url).toContain("client_id=figma-client-a");
		expect(startBBody.authorize_url).toContain("client_id=figma-client-b");

		expect((await testRequest(cliPath("Figma DCR Group", `/oauth/${body.id}/callback`), {
			method: "POST",
			token: vaultToken,
			body: { code: "figma-code-a", redirect_uri: "http://127.0.0.1/callback", state: startABody.state },
		})).status).toBe(200);
		expect((await testRequest(cliPath("Figma DCR Group", `/oauth/${body.id}/callback`), {
			method: "POST",
			token: peerVault,
			body: { code: "figma-code-b", redirect_uri: "http://127.0.0.1/callback", state: startBBody.state },
		})).status).toBe(200);

		const grantA = await readVault(`access:${body.id}:${seed.masterUser.id}`);
		const grantB = await readVault(`access:${body.id}:${peer.id}`);
		expect(grantA.oauth_client_id).toBe("figma-client-a");
		expect(grantA.oauth_client_secret).toBe("figma-secret-a");
		expect(grantB.oauth_client_id).toBe("figma-client-b");
		expect(grantB.oauth_client_secret).toBe("figma-secret-b");
		await expect(readVault(`access:${body.id}`)).rejects.toThrow();

		const envA = await testRequest(cliPath("Figma DCR Group", "/env"), { method: "POST", token: vaultToken });
		const envB = await testRequest(cliPath("Figma DCR Group", "/env"), { method: "POST", token: peerVault });
		const envABody = await envA.json();
		const envBBody = await envB.json();
		expect(envABody.mcp[0].headers.Authorization).toBe("Bearer figma-access-a2");
		expect(envBBody.mcp[0].headers.Authorization).toBe("Bearer figma-access-b2");
		expect(leak(envABody, "figma-secret-a", "figma-secret-b", "figma-refresh-a2")).toBe(false);

		const patched = await testRequest(groupPath("Figma DCR Group", `/integrations/${body.id}`), {
			method: "PATCH",
			token: webToken,
			body: { logo_url: "https://cdn.example.com/figma.svg" },
		});
		const patchedBody = await patched.json();
		expect(patched.status).toBe(200);
		expect(patchedBody.status).toBe("active");
		expect(patchedBody.logo_url).toBe("https://cdn.example.com/figma.svg");
	});
});
