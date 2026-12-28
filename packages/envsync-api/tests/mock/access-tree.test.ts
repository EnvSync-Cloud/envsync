import { beforeAll, describe, expect, mock, spyOn, test } from "bun:test";

import { KMSClient, type VaultReadResult } from "@/libs/kms/client";
import { setProviderHostResolverForTests } from "@/helpers/provider-url";
import { setAccessOAuthFetchForTests } from "@/services/access-tree.service";
import { TOKEN_VAULT_SCOPE_ID } from "@/services/token-vault.contract";
import { getDB, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";
import { signTestJwt, verifySignedTestJwt } from "../helpers/signed-jwt";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: verifySignedTestJwt,
}));

const SECRET = "fc-live-secret-91ab";
const GITHUB = "ghp_user_token_77cd";
const CLIENT_SECRET = "oauth-client-secret-7f3d";

let seed: SeedOrgResult;
let other: SeedOrgResult;
let viewerToken = "";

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

function sign(sub: string, claims: Record<string, unknown>) {
	return signTestJwt(sub, claims);
}

/** Access-tree routes need a string scope claim with token_vault. */
function scoped(sub: string, claims: Record<string, unknown> = {}) {
	return sign(sub, { scope: "token_vault", ...claims });
}

describe.serial("access trees", () => {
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
		viewerToken = await scoped(viewer.authServiceId);
		await enable(seed.masterUser.token);
		await enable(other.masterUser.token);
	}, 120000);

	test("api key and header secrets stay in miniKMS and inject by host or query", async () => {
		const token = await scoped(seed.masterUser.authServiceId);
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token,
			body: { name: "Research", step_up_required: false },
		});
		expect(created.status).toBe(201);

		const firecrawl = await testRequest("/api/token_vault/access/Research/integrations", {
			method: "POST",
			token,
			body: {
				name: "Firecrawl",
				kind: "api_key",
				host: "api.firecrawl.dev",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				env_name: "FIRECRAWL_API_KEY",
				secret: SECRET,
			},
		});
		const firecrawlBody = await firecrawl.json();
		expect(firecrawl.status).toBe(201);
		expect(firecrawlBody.credential_hint).toBe("91ab");
		expect(JSON.stringify(firecrawlBody).includes(SECRET)).toBe(false);

		const linear = await testRequest("/api/token_vault/access/Research/integrations", {
			method: "POST",
			token,
			body: {
				name: "Linear",
				kind: "header",
				host: "api.linear.app",
				query_param: "api_key",
				secret: "lin_api_key_22ef",
			},
		});
		expect(linear.status).toBe(201);

		const db = await getDB();
		const rows = await db
			.selectFrom("token_vault_integration")
			.selectAll()
			.where("org_id", "=", seed.org.id)
			.execute();
		const stored = JSON.stringify(rows);
		expect(stored.includes(SECRET)).toBe(false);
		expect(stored.includes("lin_api_key_22ef")).toBe(false);
		expect(rows.find(row => row.name === "Firecrawl")?.vault_key?.startsWith("access:")).toBe(true);

		const inject = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			token,
			body: { host: "api.firecrawl.dev", path: "/v1/scrape", query: { q: "docs" } },
		});
		const injectBody = await inject.json();
		expect(inject.status).toBe(200);
		expect(injectBody.matched).toBe(true);
		expect(injectBody.headers.Authorization).toBe(`Bearer ${SECRET}`);
		expect(injectBody.query.q).toBe("docs");

		const queried = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			token,
			body: { host: "api.linear.app:443", path: "/graphql", query: { team: "eng" } },
		});
		const queriedBody = await queried.json();
		expect(queriedBody.matched).toBe(true);
		expect(queriedBody.query.api_key).toBe("lin_api_key_22ef");
		expect(queriedBody.query.team).toBe("eng");
		expect(queriedBody.headers).toEqual({});

		const miss = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			token,
			body: { host: "example.com", path: "/" },
		});
		expect((await miss.json()).matched).toBe(false);

		const found = await testRequest("/api/token_vault/access", {
			token,
			query: { q: "firecrawl.dev" },
		});
		const foundBody = await found.json();
		expect(foundBody.access_trees.map((tree: { name: string }) => tree.name)).toEqual(["Research"]);

		const tree = await testRequest("/api/token_vault/access/Research", { token });
		const treeBody = await tree.json();
		expect(tree.status).toBe(200);
		expect(treeBody.integrations.map((item: { name: string }) => item.name).sort()).toEqual(["Firecrawl", "Linear"]);
		expect(JSON.stringify(treeBody).includes(SECRET)).toBe(false);

		const env = await testRequest("/api/token_vault/access/Research/env", {
			method: "POST",
			token,
		});
		expect((await env.json()).env.FIRECRAWL_API_KEY).toBe(SECRET);

		const foreign = await testRequest("/api/token_vault/access", { token: await scoped(other.masterUser.authServiceId) });
		expect((await foreign.json()).access_trees).toEqual([]);
		const foreignGet = await testRequest("/api/token_vault/access/Research", { token: await scoped(other.masterUser.authServiceId) });
		expect(foreignGet.status).toBe(404);

		const denied = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: viewerToken,
			body: { name: "Nope" },
		});
		expect((await denied.json()).code).toBe("TOKEN_VAULT_FORBIDDEN");

		const duplicate = await testRequest("/api/token_vault/access", {
			method: "POST",
			token,
			body: { name: "Research" },
		});
		expect((await duplicate.json()).code).toBe("ACCESS_TREE_EXISTS");
	});

	test("material response lists injected query keys", async () => {
		const token = await scoped(seed.masterUser.authServiceId);
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token,
			body: { name: "Material", step_up_required: false },
		});
		expect(created.status).toBe(201);

		const pager = await testRequest("/api/token_vault/access/Material/integrations", {
			method: "POST",
			token,
			body: {
				name: "PagerDuty",
				kind: "header",
				host: "api.pagerduty.com",
				query_param: "api_key",
				secret: "pd_api_key_7c1f",
			},
		});
		expect(pager.status).toBe(201);

		// The echoed caller keys are never listed. The injected key is listed
		// even when the caller sent that same value itself.
		const inject = await testRequest("/api/token_vault/access/Material/inject", {
			method: "POST",
			token,
			body: {
				host: "api.pagerduty.com",
				path: "/incidents",
				query: { team: "eng", api_key: "pd_api_key_7c1f" },
			},
		});
		const injectBody = await inject.json();
		expect(inject.status).toBe(200);
		expect(injectBody.query.api_key).toBe("pd_api_key_7c1f");
		expect(injectBody.query.team).toBe("eng");
		expect(injectBody.injected_query_keys).toEqual(["api_key"]);

		// A header-only integration injects no query key and lists none.
		const firewatch = await testRequest("/api/token_vault/access/Material/integrations", {
			method: "POST",
			token,
			body: {
				name: "Firewatch",
				kind: "api_key",
				host: "api.firewatch.dev",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				secret: "fw_live_4d22",
			},
		});
		expect(firewatch.status).toBe(201);
		const headerOnly = await testRequest("/api/token_vault/access/Material/inject", {
			method: "POST",
			token,
			body: { host: "api.firewatch.dev", path: "/v1/rooms", query: { room: "eng" } },
		});
		const headerBody = await headerOnly.json();
		expect(headerOnly.status).toBe(200);
		expect(headerBody.injected_query_keys).toEqual([]);
		expect(headerBody.query.room).toBe("eng");
	});

	test("oauth stays pending until the callback stores the user token", async () => {
		const token = await scoped(seed.masterUser.authServiceId);
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token,
			body: { name: "Dev" },
		});
		expect(created.status).toBe(201);
		const added = await testRequest("/api/token_vault/access/Dev/integrations", {
			method: "POST",
			token,
			body: {
				name: "GitHub",
				kind: "oauth",
				host: "api.github.com",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				oauth_authorize_url: "https://github.com/login/oauth/authorize",
				oauth_token_url: "https://github.com/login/oauth/access_token",
				oauth_scopes: "repo",
				oauth_client_id: "client-1",
				oauth_client_secret: CLIENT_SECRET,
			},
		});
		const addedBody = await added.json();
		expect(added.status).toBe(201);
		expect(addedBody.status).toBe("pending_auth");
		expect(addedBody.credential_hint).toBeNull();

		const pending = await testRequest("/api/token_vault/access/Dev/inject", {
			method: "POST",
			token,
			body: { host: "api.github.com", path: "/user" },
		});
		const pendingBody = await pending.json();
		expect(pendingBody.pending_auth).toBe(true);
		expect(pendingBody.headers).toEqual({});
		expect(JSON.stringify(pendingBody).includes(GITHUB)).toBe(false);

		const start = await testRequest(`/api/token_vault/access/Dev/oauth/${addedBody.id}/start`, {
			token,
		});
		const startBody = await start.json();
		expect(start.status).toBe(200);
		expect(startBody.authorize_url).toContain("client_id=client-1");
		expect(startBody.authorize_url).toContain("code_challenge_method=S256");
		expect(startBody.authorize_url).toContain(`state=${startBody.state}`);
		expect(startBody.status).toBe("pending_auth");

		setAccessOAuthFetchForTests(async (_url, init) => {
			const body = String(init.body ?? "");
			expect(body).toContain("grant_type=authorization_code");
			expect(body).toContain("code_verifier=");
			expect(body).toContain(`client_secret=${CLIENT_SECRET}`);
			return new Response(JSON.stringify({ access_token: GITHUB, refresh_token: "refresh-1" }), { status: 200 });
		});
		try {
			const callback = await testRequest(`/api/token_vault/access/Dev/oauth/${addedBody.id}/callback`, {
				method: "POST",
				token,
				body: { code: "auth-code", redirect_uri: "http://127.0.0.1/callback", state: startBody.state },
			});
			const callbackBody = await callback.json();
			expect(callback.status).toBe(200);
			expect(callbackBody.status).toBe("active");
			expect(JSON.stringify(callbackBody).includes(GITHUB)).toBe(false);
		} finally {
			setAccessOAuthFetchForTests(null);
		}

		const db = await getDB();
		const grants = await db.selectFrom("token_vault_user_credential").selectAll().execute();
		expect(JSON.stringify(grants).includes(GITHUB)).toBe(false);
		expect(JSON.stringify(grants).includes(CLIENT_SECRET)).toBe(false);

		const ready = await testRequest("/api/token_vault/access/Dev/inject", {
			method: "POST",
			token,
			body: { host: "api.github.com", path: "/user" },
		});
		const readyBody = await ready.json();
		expect(readyBody.headers.Authorization).toBe(`Bearer ${GITHUB}`);
		expect(readyBody.pending_auth).toBe(false);

		const listed = await testRequest("/api/token_vault/access", {
			token,
			query: { q: "github" },
		});
		const github = (await listed.json()).access_trees
			.flatMap((tree: { integrations: Array<{ name: string; status: string }> }) => tree.integrations)
			.find((item: { name: string }) => item.name === "GitHub");
		expect(github.status).toBe("active");
	});

	test("step-up blocks inject until elevated_until is in the future", async () => {
		const token = await scoped(seed.masterUser.authServiceId);
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token,
			body: { name: "Guarded", step_up_required: true },
		});
		expect(created.status).toBe(201);
		const added = await testRequest("/api/token_vault/access/Guarded/integrations", {
			method: "POST",
			token,
			body: {
				name: "User API",
				kind: "header",
				host: "api.example.test",
				header_name: "X-Api-Key",
				secret: "header-secret-44aa",
			},
		});
		expect(added.status).toBe(201);

		const blocked = await testRequest("/api/token_vault/access/Guarded/inject", {
			method: "POST",
			token,
			body: { host: "api.example.test", path: "/" },
		});
		const blockedBody = await blocked.json();
		expect(blocked.status).toBe(403);
		expect(blockedBody.code).toBe("STEP_UP_REQUIRED");
		expect(blockedBody.authorize_url).toContain("prompt=login");
		expect(blockedBody.authorize_url).toContain("max_age=0");
		expect(JSON.stringify(blockedBody).includes("header-secret-44aa")).toBe(false);

		const expired = await sign(seed.masterUser.authServiceId, {
			scope: "token_vault step_up",
			elevated_until: Math.floor(Date.now() / 1000) - 30,
		});
		const stale = await testRequest("/api/token_vault/access/Guarded/inject", {
			method: "POST",
			token: expired,
			body: { host: "api.example.test", path: "/" },
		});
		expect((await stale.json()).code).toBe("STEP_UP_REQUIRED");

		const fresh = await sign(seed.masterUser.authServiceId, {
			scope: "token_vault step_up",
			elevated_until: Math.floor(Date.now() / 1000) + 300,
		});
		const allowed = await testRequest("/api/token_vault/access/Guarded/inject", {
			method: "POST",
			token: fresh,
			body: { host: "api.example.test", path: "/" },
		});
		const allowedBody = await allowed.json();
		expect(allowed.status).toBe(200);
		expect(allowedBody.headers["X-Api-Key"]).toBe("header-secret-44aa");

		const mcp = await sign(seed.masterUser.authServiceId, { scope: "mcp:secrets.read" });
		const refused = await testRequest("/api/token_vault/access/Guarded/inject", {
			method: "POST",
			token: mcp,
			body: { host: "api.example.test", path: "/" },
		});
		expect((await refused.json()).code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");
	});

	test("list and get include the project stamp and patch/delete keep the name immutable", async () => {
		const { seedApp, seedEnvType } = await import("../helpers/db");
		const token = await scoped(seed.masterUser.authServiceId);
		const app = await seedApp(seed.org.id, { name: "Stamp App" });
		const env = await seedEnvType(seed.org.id, app.id, { name: "development" });
		const foreignApp = await seedApp(other.org.id, { name: "Foreign App" });

		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token,
			body: { name: "StampTree", step_up_required: false, app_id: app.id, env_type_id: env.id },
		});
		expect(created.status).toBe(201);
		const createdBody = await created.json();
		expect(createdBody.app_id).toBe(app.id);
		expect(createdBody.env_type_id).toBe(env.id);

		const listed = await testRequest("/api/token_vault/access", { token });
		const listedTree = (await listed.json()).access_trees.find((tree: { name: string }) => tree.name === "StampTree");
		expect(listedTree.app_id).toBe(app.id);
		expect(listedTree.env_type_id).toBe(env.id);

		const got = await testRequest("/api/token_vault/access/StampTree", { token });
		const gotBody = await got.json();
		expect(got.status).toBe(200);
		expect(gotBody.app_id).toBe(app.id);
		expect(gotBody.env_type_id).toBe(env.id);

		const renamed = await testRequest("/api/token_vault/access/StampTree", {
			method: "PATCH",
			token,
			body: { name: "Other Name" },
		});
		expect((await renamed.json()).code).toBe("ACCESS_TREE_NAME_IMMUTABLE");

		const foreign = await testRequest("/api/token_vault/access/StampTree", {
			method: "PATCH",
			token,
			body: { app_id: foreignApp.id },
		});
		expect((await foreign.json()).code).toBe("ACCESS_TREE_SCOPE_INVALID");

		const envOnly = await testRequest("/api/token_vault/access/StampTree", {
			method: "PATCH",
			token,
			body: { app_id: null, env_type_id: env.id },
		});
		expect((await envOnly.json()).code).toBe("ACCESS_TREE_SCOPE_INVALID");

		const cleared = await testRequest("/api/token_vault/access/StampTree", {
			method: "PATCH",
			token,
			body: { app_id: null, env_type_id: null },
		});
		expect(cleared.status).toBe(200);
		expect((await cleared.json()).app_id).toBeNull();

		const header = await testRequest("/api/token_vault/access/StampTree/integrations", {
			method: "POST",
			token,
			body: {
				name: "Temp Host",
				kind: "header",
				host: "api.temp.test",
				header_name: "X-Api-Key",
				secret: "temp-secret-11aa",
			},
		});
		const headerBody = await header.json();
		expect(header.status).toBe(201);
		const removed = await testRequest(`/api/token_vault/access/StampTree/integrations/${headerBody.id}`, {
			method: "DELETE",
			token,
		});
		expect(removed.status).toBe(200);
		const miss = await testRequest("/api/token_vault/access/StampTree/inject", {
			method: "POST",
			token,
			body: { host: "api.temp.test", path: "/" },
		});
		expect((await miss.json()).matched).toBe(false);

		const deleted = await testRequest("/api/token_vault/access/StampTree", { method: "DELETE", token });
		expect(deleted.status).toBe(200);
		const missing = await testRequest("/api/token_vault/access/StampTree", { token });
		expect(missing.status).toBe(404);
	});

	test("connector credentials write as miniKMS secret entries under access vault keys", async () => {
		const token = await scoped(seed.masterUser.authServiceId);
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token,
			body: { name: "KmsType" },
		});
		expect(created.status).toBe(201);

		const kms = await KMSClient.getInstance();
		const write = spyOn(kms, "vaultWrite");
		try {
			const added = await testRequest("/api/token_vault/access/KmsType/integrations", {
				method: "POST",
				token,
				body: {
					name: "Typed",
					kind: "api_key",
					host: "typed.example.test",
					header_name: "Authorization",
					header_prefix: "Bearer ",
					secret: "typed-secret-91ab",
				},
			});
			expect(added.status).toBe(201);
			expect(write).toHaveBeenCalled();
			const req = write.mock.calls[0]?.[0] as {
				entryType: string;
				key: string;
				envTypeId?: string;
				value: Buffer;
			};
			expect(req.entryType).toBe("secret");
			expect(req.key.startsWith("access:")).toBe(true);
			expect(req.envTypeId).toBe("access");
			expect(req.value.toString("utf8")).toContain("typed-secret-91ab");
		} finally {
			write.mockRestore();
		}
	});

	test("inject still reads credentials stored under the legacy integration entry type", async () => {
		const token = await scoped(seed.masterUser.authServiceId);
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token,
			body: { name: "LegacyKms" },
		});
		expect(created.status).toBe(201);
		const added = await testRequest("/api/token_vault/access/LegacyKms/integrations", {
			method: "POST",
			token,
			body: {
				name: "Legacy",
				kind: "api_key",
				host: "legacy.example.test",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				secret: "legacy-secret-22ef",
			},
		});
		expect(added.status).toBe(201);

		const db = await getDB();
		const row = await db
			.selectFrom("token_vault_integration")
			.select(["vault_key"])
			.where("org_id", "=", seed.org.id)
			.where("name", "=", "Legacy")
			.executeTakeFirstOrThrow();
		expect(row.vault_key?.startsWith("access:")).toBe(true);

		const kms = await KMSClient.getInstance();
		const originalRead = kms.vaultRead.bind(kms);
		const read = spyOn(kms, "vaultRead");
		read.mockImplementation(async (req, session) => {
			if (req.key === row.vault_key && req.entryType === "secret") {
				const err = new Error("NOT_FOUND") as Error & { code: number };
				err.code = 5;
				throw err;
			}
			if (req.key === row.vault_key && req.entryType === "integration") {
				const legacy: VaultReadResult = {
					id: "legacy",
					orgId: seed.org.id,
					scopeId: TOKEN_VAULT_SCOPE_ID,
					entryType: "integration",
					key: req.key,
					envTypeId: "access",
					encryptedValue: Buffer.from(JSON.stringify({ secret: "legacy-secret-22ef" }), "utf8"),
					keyVersionId: "kv",
					version: 1,
					createdAt: "0",
					createdBy: seed.masterUser.id,
				};
				return legacy;
			}
			return originalRead(req, session);
		});
		try {
			const inject = await testRequest("/api/token_vault/access/LegacyKms/inject", {
				method: "POST",
				token,
				body: { host: "legacy.example.test", path: "/" },
			});
			const injectBody = await inject.json();
			expect(inject.status).toBe(200);
			expect(injectBody.headers.Authorization).toBe("Bearer legacy-secret-22ef");
		} finally {
			read.mockRestore();
		}
	});
});
