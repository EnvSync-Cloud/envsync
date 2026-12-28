import { beforeAll, describe, expect, mock, test } from "bun:test";

import { setProviderHostResolverForTests } from "@/helpers/provider-url";
import { seedApp, seedEnvType, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";
import { signTestJwt, verifySignedTestJwt } from "../helpers/signed-jwt";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: verifySignedTestJwt,
}));

const SECRET = "ag-header-secret-51c9";
const OAUTH_SECRET = "ag-oauth-client-7f3d";

let seed: SeedOrgResult;
let other: SeedOrgResult;
let viewerToken = "";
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

function cookieOf(token: string) {
	const csrf = "access-group-csrf-2a9e";
	return { Cookie: `access_token=${token}; envsync_csrf=${csrf}`, "X-CSRF-Token": csrf };
}

function groupPath(name: string, suffix = "") {
	return `/api/machine_vault/access-groups/${encodeURIComponent(name)}${suffix}`;
}

describe.serial("access groups dashboard aliases", () => {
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
		await enable(seed.masterUser.token);
		await enable(other.masterUser.token);
	}, 120000);

	test("creates lists and deletes a group without a token_vault scope", async () => {
		const created = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Research Group", step_up_required: false },
		});
		expect(created.status).toBe(201);
		const createdBody = await created.json();
		expect(createdBody.name).toBe("Research Group");
		expect(createdBody.app_id).toBeNull();
		expect(createdBody.env_type_id).toBeNull();
		expect(JSON.stringify(createdBody).includes(SECRET)).toBe(false);

		const duplicate = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Research Group" },
		});
		expect(duplicate.status).toBe(422);
		expect((await duplicate.json()).code).toBe("ACCESS_TREE_EXISTS");

		const viewerDenied = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: viewerToken,
			body: { name: "Viewer Group" },
		});
		expect(viewerDenied.status).toBe(403);
		const viewerList = await testRequest("/api/machine_vault/access-groups", { token: viewerToken });
		expect(viewerList.status).toBe(403);

		const cookieList = await testRequest("/api/machine_vault/access-groups", {
			headers: cookieOf(webToken),
		});
		expect(cookieList.status).toBe(200);
		const cookieBody = await cookieList.json();
		expect(cookieBody.access_groups.some((group: { name: string }) => group.name === "Research Group")).toBe(true);

		const vaultDenied = await testRequest("/api/token_vault/access", {
			headers: cookieOf(webToken),
		});
		expect(vaultDenied.status).toBe(403);
		expect((await vaultDenied.json()).code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");

		const cliList = await testRequest("/api/token_vault/access", { token: vaultToken });
		expect(cliList.status).toBe(200);
		const cliBody = await cliList.json();
		const cliTree = cliBody.access_trees.find((tree: { name: string }) => tree.name === "Research Group");
		expect(cliTree?.name).toBe("Research Group");
		expect(cliTree?.app_id).toBeNull();

		const got = await testRequest(groupPath("Research Group"), { token: webToken });
		expect(got.status).toBe(200);
		expect((await got.json()).name).toBe("Research Group");

		const deleted = await testRequest(groupPath("Research Group"), { method: "DELETE", token: webToken });
		expect(deleted.status).toBe(200);
		const missing = await testRequest(groupPath("Research Group"), { token: webToken });
		expect(missing.status).toBe(404);
		const missingCli = await testRequest(`/api/token_vault/access/${encodeURIComponent("Research Group")}`, {
			token: vaultToken,
		});
		expect(missingCli.status).toBe(404);
	});

	test("attaches and removes connectors without returning secrets", async () => {
		const created = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Connector Group" },
		});
		expect(created.status).toBe(201);

		const header = await testRequest(groupPath("Connector Group", "/integrations"), {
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
		expect(headerBody.host).toBe("api.firecrawl.dev");
		expect(JSON.stringify(headerBody).includes(SECRET)).toBe(false);

		const oauth = await testRequest(groupPath("Connector Group", "/integrations"), {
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
				oauth_client_secret: OAUTH_SECRET,
			},
		});
		const oauthBody = await oauth.json();
		expect(oauth.status).toBe(201);
		expect(oauthBody.status).toBe("pending_auth");
		expect(JSON.stringify(oauthBody).includes(OAUTH_SECRET)).toBe(false);

		const listed = await testRequest(groupPath("Connector Group"), { token: webToken });
		const listedBody = await listed.json();
		expect(listedBody.integrations.map((item: { host: string }) => item.host).sort()).toEqual([
			"api.firecrawl.dev",
			"api.github.com",
		]);
		expect(JSON.stringify(listedBody).includes(SECRET)).toBe(false);
		expect(JSON.stringify(listedBody).includes(OAUTH_SECRET)).toBe(false);

		const removed = await testRequest(
			groupPath("Connector Group", `/integrations/${headerBody.id}`),
			{ method: "DELETE", token: webToken },
		);
		expect(removed.status).toBe(200);

		const inject = await testRequest(`/api/token_vault/access/${encodeURIComponent("Connector Group")}/inject`, {
			method: "POST",
			token: vaultToken,
			body: { host: "api.firecrawl.dev", path: "/" },
		});
		expect((await inject.json()).matched).toBe(false);
	});

	test("patches the project stamp on both dashboard and CLI gets", async () => {
		const app = await seedApp(seed.org.id, { name: "Research App" });
		const env = await seedEnvType(seed.org.id, app.id, { name: "development" });
		const foreign = await seedApp(other.org.id, { name: "Other Org App" });

		const created = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Stamp Group" },
		});
		expect(created.status).toBe(201);

		const stamped = await testRequest(groupPath("Stamp Group"), {
			method: "PATCH",
			token: webToken,
			body: { app_id: app.id, env_type_id: env.id },
		});
		expect(stamped.status).toBe(200);
		const stampedBody = await stamped.json();
		expect(stampedBody.app_id).toBe(app.id);
		expect(stampedBody.env_type_id).toBe(env.id);

		const dashboardGet = await testRequest(groupPath("Stamp Group"), { token: webToken });
		const dashboardBody = await dashboardGet.json();
		expect(dashboardBody.app_id).toBe(app.id);
		expect(dashboardBody.env_type_id).toBe(env.id);

		const cliGet = await testRequest(`/api/token_vault/access/${encodeURIComponent("Stamp Group")}`, {
			token: vaultToken,
		});
		const cliBody = await cliGet.json();
		expect(cliBody.app_id).toBe(app.id);
		expect(cliBody.env_type_id).toBe(env.id);

		const foreignPatch = await testRequest(groupPath("Stamp Group"), {
			method: "PATCH",
			token: webToken,
			body: { app_id: foreign.id },
		});
		expect((await foreignPatch.json()).code).toBe("ACCESS_TREE_SCOPE_INVALID");

		const envWithoutApp = await testRequest(groupPath("Stamp Group"), {
			method: "PATCH",
			token: webToken,
			body: { app_id: null, env_type_id: env.id },
		});
		expect((await envWithoutApp.json()).code).toBe("ACCESS_TREE_SCOPE_INVALID");

		const renamed = await testRequest(groupPath("Stamp Group"), {
			method: "PATCH",
			token: webToken,
			body: { name: "Renamed Group" },
		});
		expect((await renamed.json()).code).toBe("ACCESS_TREE_NAME_IMMUTABLE");

		const stepUp = await testRequest(groupPath("Stamp Group"), {
			method: "PATCH",
			token: webToken,
			body: { step_up_required: true },
		});
		expect((await stepUp.json()).step_up_required).toBe(true);

		const stampOnly = await testRequest(groupPath("Stamp Group"), {
			method: "PATCH",
			token: webToken,
			body: { app_id: app.id, env_type_id: env.id },
		});
		const stampOnlyBody = await stampOnly.json();
		expect(stampOnlyBody.app_id).toBe(app.id);
		expect(stampOnlyBody.step_up_required).toBe(true);

		const coerced = await testRequest(`/api/token_vault/access/${encodeURIComponent("Stamp Group")}`, {
			method: "PATCH",
			token: vaultToken,
			body: { step_up_required: "true" },
		});
		expect(coerced.status).toBe(400);
	});

	test("matching id deletes a group", async () => {
		const created = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Id Match Group" },
		});
		expect(created.status).toBe(201);
		const createdBody = await created.json<{ id: string; name: string }>();

		const deleted = await testRequest(groupPath("Id Match Group"), {
			method: "DELETE",
			token: webToken,
			query: { id: createdBody.id },
		});
		expect(deleted.status).toBe(200);
		expect((await deleted.json()).removed).toBe(true);

		const missing = await testRequest(groupPath("Id Match Group"), { token: webToken });
		expect(missing.status).toBe(404);

		const replay = await testRequest(groupPath("Id Match Group"), {
			method: "DELETE",
			token: webToken,
			query: { id: createdBody.id },
		});
		expect(replay.status).toBe(404);
	});

	test("stale id after delete and recreate leaves the replacement intact", async () => {
		const first = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Stale Id Group" },
		});
		expect(first.status).toBe(201);
		const firstBody = await first.json<{ id: string }>();

		const removed = await testRequest(groupPath("Stale Id Group"), {
			method: "DELETE",
			token: webToken,
			query: { id: firstBody.id },
		});
		expect(removed.status).toBe(200);

		const replacement = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Stale Id Group" },
		});
		expect(replacement.status).toBe(201);
		const replacementBody = await replacement.json<{ id: string }>();
		expect(replacementBody.id).not.toBe(firstBody.id);

		const connector = await testRequest(groupPath("Stale Id Group", "/integrations"), {
			method: "POST",
			token: webToken,
			body: {
				name: "Replacement Host",
				kind: "header",
				host: "api.replacement.test",
				header_name: "X-Api-Key",
				secret: SECRET,
			},
		});
		expect(connector.status).toBe(201);

		const stale = await testRequest(groupPath("Stale Id Group"), {
			method: "DELETE",
			token: webToken,
			query: { id: firstBody.id },
		});
		expect(stale.status).toBe(409);
		expect((await stale.json()).code).toBe("ACCESS_TREE_CHANGED");

		const kept = await testRequest(groupPath("Stale Id Group"), { token: webToken });
		expect(kept.status).toBe(200);
		const keptBody = await kept.json<{ id: string; integrations: Array<{ host: string }> }>();
		expect(keptBody.id).toBe(replacementBody.id);
		expect(keptBody.integrations.map((item) => item.host)).toEqual(["api.replacement.test"]);
	});

	test("delete without an id keeps name-only behaviour on dashboard and CLI", async () => {
		const dashboard = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: "Legacy Dashboard Group" },
		});
		expect(dashboard.status).toBe(201);

		const dashboardDeleted = await testRequest(groupPath("Legacy Dashboard Group"), {
			method: "DELETE",
			token: webToken,
		});
		expect(dashboardDeleted.status).toBe(200);
		const dashboardMissing = await testRequest(groupPath("Legacy Dashboard Group"), { token: webToken });
		expect(dashboardMissing.status).toBe(404);

		const cli = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: vaultToken,
			body: { name: "Legacy CLI Group" },
		});
		expect(cli.status).toBe(201);
		const cliBody = await cli.json<{ id: string }>();

		const cliMatched = await testRequest(`/api/token_vault/access/${encodeURIComponent("Legacy CLI Group")}`, {
			method: "DELETE",
			token: vaultToken,
			query: { id: cliBody.id },
		});
		expect(cliMatched.status).toBe(200);

		const cliAgain = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: vaultToken,
			body: { name: "Legacy CLI Group" },
		});
		expect(cliAgain.status).toBe(201);

		const cliLegacy = await testRequest(`/api/token_vault/access/${encodeURIComponent("Legacy CLI Group")}`, {
			method: "DELETE",
			token: vaultToken,
		});
		expect(cliLegacy.status).toBe(200);
		const cliMissing = await testRequest(`/api/token_vault/access/${encodeURIComponent("Legacy CLI Group")}`, {
			token: vaultToken,
		});
		expect(cliMissing.status).toBe(404);
	});

	test("rejects reserved group names on dashboard and CLI creates", async () => {
		const dashboard = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name: ".." },
		});
		expect(dashboard.status).toBe(400);

		const cli = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: vaultToken,
			body: { name: "." },
		});
		expect(cli.status).toBe(422);
		expect((await cli.json()).code).toBe("ACCESS_TREE_INVALID");
	});
});
