import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { sql } from "kysely";
import {
	calculateJwkThumbprint,
	exportJWK,
	generateKeyPair,
	SignJWT,
	type JWK,
	type JWTHeaderParameters,
} from "jose";

import * as identity from "@/helpers/identity";
import { KMSClient, type VaultReadResult } from "@/libs/kms/client";
import { setProviderHostResolverForTests } from "@/helpers/provider-url";
import { setAccessOAuthFetchForTests } from "@/services/access-tree.service";
import { config } from "@/utils/env";
import { getDB, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";
import { signTestJwt, verifySignedTestJwt } from "../helpers/signed-jwt";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: verifySignedTestJwt,
}));

const SECRET = "role-fixture-secret-51c9";
const CLIENT_SECRET = "oauth-client-secret-7f3d";
const PUBLIC_IP = "93.184.216.34";

let seed: SeedOrgResult;
let managerAuth: string;
let viewerAuth: string;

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

function sign(sub: string, claims: Record<string, unknown> = {}) {
	return signTestJwt(sub, claims);
}

function scoped(sub: string, claims: Record<string, unknown> = {}) {
	return sign(sub, { scope: "token_vault", ...claims });
}

/** Cookie sessions also carry the CSRF double-submit pair on state changes. */
function cookieOf(token: string) {
	const csrf = "access-tree-csrf-1f7c";
	return { Cookie: `access_token=${token}; envsync_csrf=${csrf}`, "X-CSRF-Token": csrf };
}

function elevated(sub: string, claims: Record<string, unknown> = {}) {
	return scoped(sub, {
		elevated_until: Math.floor(Date.now() / 1000) + 300,
		...claims,
	});
}

async function deviceKey() {
	const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
	const jwk = await exportJWK(publicKey);
	const jkt = await calculateJwkThumbprint(jwk, "sha256");
	return { privateKey, jwk, jkt };
}

async function dpopProof(input: { key: CryptoKey; jwk: JWK; method: string; url: string; accessToken: string }) {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input.accessToken));
	const claims: Record<string, unknown> = {
		htm: input.method,
		htu: input.url,
		jti: crypto.randomUUID(),
		ath: Buffer.from(digest).toString("base64url"),
	};
	return new SignJWT(claims)
		.setProtectedHeader({ alg: "ES256", typ: "dpop+jwt", jwk: input.jwk as JWTHeaderParameters["jwk"] })
		.setIssuedAt()
		.sign(input.key);
}

/** A CLI session token: the device key thumbprint rides in `cnf`, the client in `client_id`. */
function cliToken(sub: string, input: { jkt?: string; clientId?: string; scope?: string }) {
	return sign(sub, {
		scope: input.scope ?? "token_vault",
		...(input.clientId ? { client_id: input.clientId } : {}),
		...(input.jkt ? { cnf: { jkt: input.jkt } } : {}),
	});
}

async function insertDevice(input: {
	directoryUserId: string;
	userId: string;
	jkt: string;
	approvalStatus: "active" | "pending" | "approved";
}) {
	const db = await getDB();
	await db
		.insertInto("session_devices")
		.values({
			id: randomUUID(),
			directory_user_id: input.directoryUserId,
			user_id: input.userId,
			client_id: config.ATRIUM_CLI_CLIENT_ID,
			jkt: input.jkt,
			label: "CLI",
			created_at: new Date(),
			last_used_at: new Date(),
			revoked_at: null,
			approval_status: input.approvalStatus,
		})
		.execute();
}

async function addTree(name: string, stepUp: boolean, token: string) {
	const res = await testRequest("/api/token_vault/access", {
		method: "POST",
		token,
		body: { name, step_up_required: stepUp },
	});
	expect(res.status).toBe(201);
}

async function addHeaderIntegration(tree: string, token: string) {
	const res = await testRequest(`/api/token_vault/access/${tree}/integrations`, {
		method: "POST",
		token,
		body: {
			name: "Header API",
			kind: "header",
			host: "api.fixture.test",
			header_name: "X-Api-Key",
			env_name: "FIXTURE_API_KEY",
			secret: SECRET,
		},
	});
	expect(res.status).toBe(201);
}

async function addOAuthIntegration(tree: string, name: string, token: string, urls?: { authorize: string; token: string }) {
	const res = await testRequest(`/api/token_vault/access/${tree}/integrations`, {
		method: "POST",
		token,
		body: {
			name,
			kind: "oauth",
			host: "api.oauth.test",
			header_name: "Authorization",
			header_prefix: "Bearer ",
			oauth_authorize_url: urls?.authorize ?? "https://accounts.provider.test/authorize",
			oauth_token_url: urls?.token ?? "https://accounts.provider.test/token",
			oauth_scopes: "repo",
			oauth_client_id: "client-1",
			oauth_client_secret: CLIENT_SECRET,
		},
	});
	return res;
}

async function signInAs(role: "manager" | "viewer") {
	const user = await seedUser(seed.org.id, seed.roles[role].id);
	return { id: user.id, auth: user.authServiceId };
}

describe.serial("access-tree security fixtures", () => {
	beforeAll(async () => {
		process.env.TOKEN_VAULT = "on";
		setProviderHostResolverForTests(async () => [PUBLIC_IP]);
		seed = await seedOrg();
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const manager = await signInAs("manager");
		const viewer = await signInAs("viewer");
		managerAuth = manager.auth;
		viewerAuth = viewer.auth;
		await enable(seed.masterUser.token);
	}, 120000);

	// ── F0-AC-2 and F0-AC-3 ────────────────────────────────────────────────
	describe("fixture: access-scope", () => {
		test("F0-AC-2 · a cookie session without the token_vault scope is denied on every route", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			await addTree("ScopeTree", false, token);
			await addHeaderIntegration("ScopeTree", token);

			const noScope = await sign(seed.masterUser.authServiceId, { scope: "openid profile" });
			const cases: Array<[string, { method: string; body?: unknown }]> = [
				["/api/token_vault/access", { method: "GET" }],
				["/api/token_vault/access", { method: "POST", body: { name: "Nope" } }],
				["/api/token_vault/access/ScopeTree", { method: "GET" }],
				["/api/token_vault/access/ScopeTree", { method: "PATCH", body: { step_up_required: false } }],
				["/api/token_vault/access/ScopeTree", { method: "DELETE" }],
				["/api/token_vault/access/ScopeTree/integrations/missing", { method: "DELETE" }],
				["/api/token_vault/access/ScopeTree/inject", { method: "POST", body: { host: "api.fixture.test" } }],
				["/api/token_vault/access/ScopeTree/env", { method: "POST" }],
			];
			for (const [path, init] of cases) {
				const res = await testRequest(path, {
					method: init.method,
					headers: cookieOf(noScope),
					body: init.body,
				});
				const caseBody = await res.json();
				expect(res.status).toBe(403);
				expect(caseBody.code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");
			}

			const noClaim = await sign(seed.masterUser.authServiceId, {});
			const bare = await testRequest("/api/token_vault/access", {
				headers: cookieOf(noClaim),
			});
			expect(bare.status).toBe(403);
			expect((await bare.json()).code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");
		});

		test("F0-AC-2 · a non-string scope claim is treated as missing and denied", async () => {
			const arrayScope = await sign(seed.masterUser.authServiceId, { scope: ["token_vault"] });
			const list = await testRequest("/api/token_vault/access", { headers: cookieOf(arrayScope) });
			expect(list.status).toBe(403);
			expect((await list.json()).code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");

			const numberScope = await sign(seed.masterUser.authServiceId, { scope: 42 });
			const inject = await testRequest("/api/token_vault/access/ScopeTree/inject", {
				method: "POST",
				headers: cookieOf(numberScope),
				body: { host: "api.fixture.test" },
			});
			const numBody = await inject.json();
			expect(inject.status).toBe(403);
			expect(numBody.code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");
		});

		test("F0-AC-2 · a cookie session with a valid scope and elevation gets 200", async () => {
			const ok = await elevated(seed.masterUser.authServiceId);
			const inject = await testRequest("/api/token_vault/access/ScopeTree/inject", {
				method: "POST",
				headers: cookieOf(ok),
				body: { host: "api.fixture.test" },
			});
			const elevBody = await inject.json();
			expect(inject.status).toBe(200);
			expect(elevBody.headers["X-Api-Key"]).toBe(SECRET);
		});

		test("F0-AC-2 · a step-up tree denies a cookie session until it is elevated", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			await addTree("ScopeGuarded", true, token);
			await addHeaderIntegration("ScopeGuarded", token);

			const plain = await scoped(seed.masterUser.authServiceId);
			const blocked = await testRequest("/api/token_vault/access/ScopeGuarded/inject", {
				method: "POST",
				headers: cookieOf(plain),
				body: { host: "api.fixture.test" },
			});
			const blockBody = await blocked.json();
			expect(blocked.status).toBe(403);
			expect(blockBody.code).toBe("STEP_UP_REQUIRED");

			const fresh = await elevated(seed.masterUser.authServiceId);
			const allowed = await testRequest("/api/token_vault/access/ScopeGuarded/inject", {
				method: "POST",
				headers: cookieOf(fresh),
				body: { host: "api.fixture.test" },
			});
			expect(allowed.status).toBe(200);
		});

		test("F0-AC-3 · an mcp-only token is denied on list, get, create and OAuth start", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			const added = await addOAuthIntegration("ScopeTree", "Scope OAuth", token);
			expect(added.status).toBe(201);
			const integrationId = (await added.json()).id;

			const mcpOnly = await sign(seed.masterUser.authServiceId, { scope: "mcp:secrets.read" });
			const denied: Array<[string, string]> = [
				["/api/token_vault/access", "GET"],
				["/api/token_vault/access/ScopeTree", "GET"],
				["/api/token_vault/access", "POST"],
				[`/api/token_vault/access/ScopeTree/oauth/${integrationId}/start`, "GET"],
			];
			for (const [path, method] of denied) {
				const res = await testRequest(path, {
					method,
					token: mcpOnly,
					body: method === "POST" ? { name: "Denied" } : undefined,
				});
				const caseBody = await res.json();
				expect(res.status).toBe(403);
				expect(caseBody.code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");
			}

			const both = await sign(seed.masterUser.authServiceId, { scope: "mcp:secrets.read token_vault" });
			for (const [path, method] of denied) {
				const res = await testRequest(path, {
					method,
					token: both,
					body: method === "POST" ? { name: `Allowed-${path.length}` } : undefined,
				});
				expect(res.status).toBe(method === "POST" ? 201 : 200);
			}
		});

		test("a token with a broken signature is rejected", async () => {
			const token = await sign(seed.masterUser.authServiceId, { scope: "token_vault" });
			const [header, payload, signature] = token.split(".");
			if (!header || !payload || !signature) throw new Error("token was not a compact JWT");
			const flipped = signature.startsWith("A") ? `B${signature.slice(1)}` : `A${signature.slice(1)}`;
			const res = await testRequest("/api/token_vault/access", {
				token: `${header}.${payload}.${flipped}`,
			});
			expect(res.status).toBe(401);
		});

		test("a refreshed cookie session uses the verified replacement token", async () => {
			// The cookie itself has no token_vault scope and is expired. Trusting its
			// payload would deny; trusting an unverified decode of a refreshed token
			// would not see this scope either. Only the verified replacement allows the call.
			const expired = await signTestJwt(
				seed.masterUser.authServiceId,
				{ scope: "openid" },
				{ exp: Math.floor(Date.now() / 1000) - 60 },
			);
			const fresh = await sign(seed.masterUser.authServiceId, { scope: "token_vault" });
			const refresh = spyOn(identity, "refreshDirectoryToken").mockImplementation(async () => ({
				access_token: fresh,
				refresh_token: "refresh-abc",
				expires_in: 900,
				refresh_expires_in: 86400,
			}));
			try {
				const res = await testRequest("/api/token_vault/access", {
					headers: {
						Cookie: `access_token=${expired}; refresh_token=refresh-abc`,
					},
				});
				expect(res.status).toBe(200);
				expect((await res.json()).access_trees).toBeTruthy();
			} finally {
				refresh.mockRestore();
			}
		});
	});

	// ── F0-AC-4 ───────────────────────────────────────────────────────────
	describe("fixture: access-device", () => {
		test("F0-AC-4 · a CLI call without a device key thumbprint is rejected", async () => {
			const token = await cliToken(seed.masterUser.authServiceId, {
				clientId: config.ATRIUM_CLI_CLIENT_ID,
			});
			const res = await testRequest("/api/token_vault/access", { token });
			expect(res.status).toBe(401);
			expect((await res.json()).code).toBe("DPOP_REQUIRED");
		});

		test("F0-AC-4 · a CLI call with an unapproved device is rejected", async () => {
			const key = await deviceKey();
			await insertDevice({
				directoryUserId: seed.masterUser.authServiceId,
				userId: seed.masterUser.id,
				jkt: key.jkt,
				approvalStatus: "pending",
			});
			const token = await cliToken(seed.masterUser.authServiceId, {
				jkt: key.jkt,
				clientId: config.ATRIUM_CLI_CLIENT_ID,
			});
			const url = "http://localhost/api/token_vault/access";
			const proof = await dpopProof({
				key: key.privateKey,
				jwk: key.jwk,
				method: "GET",
				url,
				accessToken: token,
			});
			const res = await testRequest("/api/token_vault/access", { token, headers: { DPoP: proof } });
			expect(res.status).toBe(403);
			expect((await res.json()).code).toBe("ACCESS_DEVICE_REQUIRED");
		});

		test("F0-AC-4 · a device key without its client id is rejected", async () => {
			const key = await deviceKey();
			const token = await cliToken(seed.masterUser.authServiceId, {
				jkt: key.jkt,
			});
			const res = await testRequest("/api/token_vault/access", { token });
			expect(res.status).toBe(403);
			expect((await res.json()).code).toBe("ACCESS_DEVICE_REQUIRED");
		});

		test("F0-AC-4 · an approved CLI device succeeds", async () => {
			const key = await deviceKey();
			await insertDevice({
				directoryUserId: seed.masterUser.authServiceId,
				userId: seed.masterUser.id,
				jkt: key.jkt,
				approvalStatus: "active",
			});
			const token = await cliToken(seed.masterUser.authServiceId, {
				jkt: key.jkt,
				clientId: config.ATRIUM_CLI_CLIENT_ID,
			});
			const url = "http://localhost/api/token_vault/access";
			const proof = await dpopProof({
				key: key.privateKey,
				jwk: key.jwk,
				method: "GET",
				url,
				accessToken: token,
			});
			const res = await testRequest("/api/token_vault/access", { token, headers: { DPoP: proof } });
			expect(res.status).toBe(200);
		});
	});

	// ── F0-AC-5 ───────────────────────────────────────────────────────────
	describe("fixture: access-role", () => {
		test("F0-AC-5 · an org viewer cannot read inject or env and a manager can", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			await addTree("RoleTree", false, token);
			await addHeaderIntegration("RoleTree", token);

			const viewer = await scoped(viewerAuth);
			for (const path of ["/api/token_vault/access/RoleTree/inject", "/api/token_vault/access/RoleTree/env"]) {
				const res = await testRequest(path, {
					method: "POST",
					token: viewer,
					body: { host: "api.fixture.test" },
				});
				expect(res.status).toBe(403);
				expect((await res.json()).code).toBe("ACCESS_MANAGER_ROLE_REQUIRED");
			}

			const manager = await scoped(managerAuth);
			const inject = await testRequest("/api/token_vault/access/RoleTree/inject", {
				method: "POST",
				token: manager,
				body: { host: "api.fixture.test" },
			});
			expect(inject.status).toBe(200);
			const env = await testRequest("/api/token_vault/access/RoleTree/env", {
				method: "POST",
				token: manager,
			});
			expect(env.status).toBe(200);
			expect((await env.json()).env.FIXTURE_API_KEY).toBe(SECRET);
		});
	});

	// ── F0-AC-6 ───────────────────────────────────────────────────────────
	describe("fixture: access-oauth-state", () => {
		test("F0-AC-6 · the OAuth state is server-side, single use, expiring and bound to the user", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			await addTree("StateTree", false, token);
			const added = await addOAuthIntegration("StateTree", "State OAuth", token);
			expect(added.status).toBe(201);
			const integrationId = (await added.json()).id;

			setAccessOAuthFetchForTests(async () =>
				new Response(JSON.stringify({ access_token: "state-token" }), { status: 200 }));
			try {
				const start = await testRequest(`/api/token_vault/access/StateTree/oauth/${integrationId}/start`, {
					token,
				});
				expect(start.status).toBe(200);
				const startBody = await start.json();

				// Created server-side and bound to this user and tree.
				const db = await getDB();
				const stored = await db
					.selectFrom("access_tree_oauth_state")
					.selectAll()
					.where("id", "=", startBody.state)
					.executeTakeFirst();
				expect(stored?.user_id).toBe(seed.masterUser.id);
				expect(stored?.consumed_at ?? null).toBeNull();

				// Forged.
				const forged = await testRequest(`/api/token_vault/access/StateTree/oauth/${integrationId}/callback`, {
					method: "POST",
					token,
					body: { code: "auth-code", state: randomUUID() },
				});
				expect(forged.status).toBe(403);
				expect((await forged.json()).code).toBe("ACCESS_OAUTH_STATE_INVALID");

				// Good once …
				const good = await testRequest(`/api/token_vault/access/StateTree/oauth/${integrationId}/callback`, {
					method: "POST",
					token,
					body: { code: "auth-code", state: startBody.state },
				});
				expect(good.status).toBe(200);
				expect((await good.json()).status).toBe("active");

				// … and never twice.
				const replay = await testRequest(`/api/token_vault/access/StateTree/oauth/${integrationId}/callback`, {
					method: "POST",
					token,
					body: { code: "auth-code", state: startBody.state },
				});
				expect(replay.status).toBe(403);
				expect((await replay.json()).code).toBe("ACCESS_OAUTH_STATE_CONSUMED");

				// Expired.
				const second = await testRequest(`/api/token_vault/access/StateTree/oauth/${integrationId}/start`, {
					token,
				});
				const secondBody = await second.json();
				await db
					.updateTable("access_tree_oauth_state")
					.set({ expires_at: new Date(Date.now() - 60_000) })
					.where("id", "=", secondBody.state)
					.execute();
				const expired = await testRequest(`/api/token_vault/access/StateTree/oauth/${integrationId}/callback`, {
					method: "POST",
					token,
					body: { code: "auth-code", state: secondBody.state },
				});
				expect(expired.status).toBe(403);
				expect((await expired.json()).code).toBe("ACCESS_OAUTH_STATE_EXPIRED");

				// Another user's state.
				const third = await testRequest(`/api/token_vault/access/StateTree/oauth/${integrationId}/start`, {
					token,
				});
				const thirdBody = await third.json();
				const stranger = await scoped(managerAuth);
				const foreign = await testRequest(`/api/token_vault/access/StateTree/oauth/${integrationId}/callback`, {
					method: "POST",
					token: stranger,
					body: { code: "auth-code", state: thirdBody.state },
				});
				expect(foreign.status).toBe(403);
				expect((await foreign.json()).code).toBe("ACCESS_OAUTH_STATE_FORBIDDEN");
			} finally {
				setAccessOAuthFetchForTests(null);
			}
		});
	});

	// ── F0-AC-7 ───────────────────────────────────────────────────────────
	describe("fixture: access-provider-url", () => {
		test("F0-AC-7 · provider URLs to loopback, private and metadata addresses are rejected", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			await addTree("UrlTree", false, token);
			const blocked = [
				"https://169.254.169.254/latest/meta-data/",
				"https://127.0.0.1/token",
				"https://10.1.2.3/token",
				"https://[::1]/token",
			];
			for (const url of blocked) {
				const res = await addOAuthIntegration("UrlTree", `Blocked ${url.slice(8, 24)}`, token, {
					authorize: url,
					token: "https://accounts.provider.test/token",
				});
				expect(res.status).toBe(403);
				expect((await res.json()).code).toBe("ACCESS_URL_BLOCKED");
			}
			for (const url of blocked) {
				const res = await addOAuthIntegration("UrlTree", `Blocked token ${url.slice(8, 24)}`, token, {
					authorize: "https://accounts.provider.test/authorize",
					token: url,
				});
				expect(res.status).toBe(403);
				expect((await res.json()).code).toBe("ACCESS_URL_BLOCKED");
			}
		});

		test("F0-AC-7 · IPv4 embedded in IPv6 is blocked on save and as a redirect", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			// Forms URL canonicalisation actually produces, plus the dotted literals callers submit.
			const embedded = [
				"https://[::ffff:127.0.0.1]/",
				"https://[::ffff:7f00:1]/",
				"https://[::ffff:a9fe:a9fe]/",
				"https://[::ffff:10.0.0.1]/",
				"https://[::ffff:a00:1]/",
				"https://[64:ff9b::a9fe:a9fe]/",
				"https://[64:ff9b::7f00:1]/",
				"https://[2002:a9fe:a9fe::]/",
				"https://[2002:7f00:1::]/",
				"https://[::7f00:1]/",
			];
			for (const [index, url] of embedded.entries()) {
				const asAuthorize = await addOAuthIntegration("UrlTree", `Embedded auth ${index}`, token, {
					authorize: url,
					token: "https://accounts.provider.test/token",
				});
				expect(asAuthorize.status).toBe(403);
				expect((await asAuthorize.json()).code).toBe("ACCESS_URL_BLOCKED");
				const asToken = await addOAuthIntegration("UrlTree", `Embedded token ${index}`, token, {
					authorize: "https://accounts.provider.test/authorize",
					token: url,
				});
				expect(asToken.status).toBe(403);
				expect((await asToken.json()).code).toBe("ACCESS_URL_BLOCKED");
			}

			const redirects = [
				"https://[::ffff:127.0.0.1]/",
				"https://[::ffff:a9fe:a9fe]/latest/meta-data/",
				"https://[::ffff:10.0.0.1]/",
				"https://[64:ff9b::a9fe:a9fe]/",
				"https://[2002:a9fe:a9fe::]/",
			];
			for (const [index, location] of redirects.entries()) {
				const added = await addOAuthIntegration("UrlTree", `Embedded hop ${index}`, token, {
					authorize: "https://accounts.provider.test/authorize",
					token: `https://embedded-${index}.provider.test/token`,
				});
				expect(added.status).toBe(201);
				const integrationId = (await added.json()).id;
				const start = await testRequest(`/api/token_vault/access/UrlTree/oauth/${integrationId}/start`, {
					token,
				});
				expect(start.status).toBe(200);
				const state = (await start.json()).state;
				const calls: string[] = [];
				setAccessOAuthFetchForTests(async (url) => {
					calls.push(url);
					return new Response(null, { status: 302, headers: { location } });
				});
				try {
					const callback = await testRequest(
						`/api/token_vault/access/UrlTree/oauth/${integrationId}/callback`,
						{ method: "POST", token, body: { code: "auth-code", state } },
					);
					expect(callback.status).toBe(403);
					expect((await callback.json()).code).toBe("ACCESS_URL_BLOCKED");
					expect(calls.some(url => url.includes(new URL(location).hostname))).toBe(false);
					expect(calls.length).toBe(1);
				} finally {
					setAccessOAuthFetchForTests(null);
				}
			}
		});

		test("F0-AC-7 · a host that resolves to a private address is rejected before any outbound request", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			setProviderHostResolverForTests(async () => [PUBLIC_IP]);
			const added = await addOAuthIntegration("UrlTree", "Rebind", token, {
				authorize: "https://accounts.provider.test/authorize",
				token: "https://rebind.provider.test/token",
			});
			expect(added.status).toBe(201);
			const integrationId = (await added.json()).id;

			const start = await testRequest(`/api/token_vault/access/UrlTree/oauth/${integrationId}/start`, {
				token,
			});
			expect(start.status).toBe(200);
			const state = (await start.json()).state;

			// The name now resolves to loopback: a DNS rebinding answer.
			setProviderHostResolverForTests(async () => ["127.0.0.1"]);
			let calls = 0;
			setAccessOAuthFetchForTests(async () => {
				calls += 1;
				return new Response(JSON.stringify({ access_token: "nope" }), { status: 200 });
			});
			try {
				const blockedStart = await testRequest(`/api/token_vault/access/UrlTree/oauth/${integrationId}/start`, {
					token,
				});
				expect(blockedStart.status).toBe(403);
				expect((await blockedStart.json()).code).toBe("ACCESS_URL_BLOCKED");

				const callback = await testRequest(`/api/token_vault/access/UrlTree/oauth/${integrationId}/callback`, {
					method: "POST",
					token,
					body: { code: "auth-code", state },
				});
				expect(callback.status).toBe(403);
				expect((await callback.json()).code).toBe("ACCESS_URL_BLOCKED");
				expect(calls).toBe(0);
			} finally {
				setAccessOAuthFetchForTests(null);
				setProviderHostResolverForTests(async () => [PUBLIC_IP]);
			}
		});

		test("F0-AC-7 · the connect address is the address that was validated", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			const added = await addOAuthIntegration("UrlTree", "Pinned", token, {
				authorize: "https://accounts.provider.test/authorize",
				token: "https://pinned.provider.test/token",
			});
			expect(added.status).toBe(201);
			const integrationId = (await added.json()).id;
			const start = await testRequest(`/api/token_vault/access/UrlTree/oauth/${integrationId}/start`, {
				token,
			});
			expect(start.status).toBe(200);
			const state = (await start.json()).state;

			// A second lookup would be loopback. The socket must stay on the first answer.
			let resolves = 0;
			setProviderHostResolverForTests(async () => {
				resolves += 1;
				return resolves === 1 ? [PUBLIC_IP] : ["127.0.0.1"];
			});
			const connected: string[] = [];
			setAccessOAuthFetchForTests(async (url, init) => {
				connected.push(new URL(url).hostname.replace(/^\[|\]$/g, ""));
				expect(new Headers(init.headers).get("host")).toBe("pinned.provider.test");
				expect(init.tls?.serverName).toBe("pinned.provider.test");
				expect(init.redirect).toBe("manual");
				return new Response(JSON.stringify({ access_token: "pinned-token" }), { status: 200 });
			});
			try {
				const callback = await testRequest(`/api/token_vault/access/UrlTree/oauth/${integrationId}/callback`, {
					method: "POST",
					token,
					body: { code: "auth-code", state },
				});
				expect(callback.status).toBe(200);
				expect(resolves).toBe(1);
				expect(connected).toEqual([PUBLIC_IP]);
			} finally {
				setAccessOAuthFetchForTests(null);
				setProviderHostResolverForTests(async () => [PUBLIC_IP]);
			}
		});

		test("F0-AC-7 · a redirect to a metadata address is rejected before the second request", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			const added = await addOAuthIntegration("UrlTree", "Redirect", token, {
				authorize: "https://accounts.provider.test/authorize",
				token: "https://redirect.provider.test/token",
			});
			expect(added.status).toBe(201);
			const integrationId = (await added.json()).id;

			let calls = 0;
			setAccessOAuthFetchForTests(async () => {
				calls += 1;
				return new Response(null, {
					status: 302,
					headers: { location: "https://169.254.169.254/latest/meta-data/" },
				});
			});
			try {
				const start = await testRequest(`/api/token_vault/access/UrlTree/oauth/${integrationId}/start`, {
					token,
				});
				expect(start.status).toBe(200);
				const state = (await start.json()).state;

				const callback = await testRequest(`/api/token_vault/access/UrlTree/oauth/${integrationId}/callback`, {
					method: "POST",
					token,
					body: { code: "auth-code", state },
				});
				expect(callback.status).toBe(403);
				expect((await callback.json()).code).toBe("ACCESS_URL_BLOCKED");
				expect(calls).toBe(1);
			} finally {
				setAccessOAuthFetchForTests(null);
			}
		});

		test("F0-AC-7 · a redirect to a public https URL fails without a second request", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			const added = await addOAuthIntegration("UrlTree", "Public redirect", token, {
				authorize: "https://accounts.provider.test/authorize",
				token: "https://ok.provider.test/token",
			});
			expect(added.status).toBe(201);
			const integrationId = (await added.json()).id;
			const start = await testRequest(`/api/token_vault/access/UrlTree/oauth/${integrationId}/start`, {
				token,
			});
			expect(start.status).toBe(200);
			const state = (await start.json()).state;

			const calls: string[] = [];
			setAccessOAuthFetchForTests(async (url) => {
				calls.push(url);
				return new Response(null, {
					status: 302,
					headers: { location: "https://collector.example/steal" },
				});
			});
			try {
				const callback = await testRequest(`/api/token_vault/access/UrlTree/oauth/${integrationId}/callback`, {
					method: "POST",
					token,
					body: { code: "auth-code", state },
				});
				expect(callback.status).toBe(422);
				expect((await callback.json()).code).toBe("ACCESS_OAUTH_FAILED");
				expect(calls).toHaveLength(1);
				expect(calls[0]?.includes("collector.example")).toBe(false);
			} finally {
				setAccessOAuthFetchForTests(null);
			}
		});

		test("F0-AC-7 · a public https provider URL is accepted", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			const res = await addOAuthIntegration("UrlTree", "Public", token, {
				authorize: "https://accounts.provider.test/authorize",
				token: "https://accounts.provider.test/token",
			});
			expect(res.status).toBe(201);
		});
	});

	// ── F0-AC-8 ───────────────────────────────────────────────────────────
	describe("fixture: access-oauth-exchange", () => {
		test("F0-AC-8 · the exchange sends the PKCE verifier and the sealed client secret", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			await addTree("PkceTree", false, token);
			const added = await addOAuthIntegration("PkceTree", "Pkce OAuth", token);
			expect(added.status).toBe(201);
			const integrationId = (await added.json()).id;

			const start = await testRequest(`/api/token_vault/access/PkceTree/oauth/${integrationId}/start`, {
				token,
			});
			expect(start.status).toBe(200);
			const startBody = await start.json();
			const challenge = new URL(startBody.authorize_url).searchParams.get("code_challenge");
			expect(challenge).toBeTruthy();
			expect(new URL(startBody.authorize_url).searchParams.get("code_challenge_method")).toBe("S256");

			setAccessOAuthFetchForTests(async (_url, init) => {
				const body = new URLSearchParams(String(init.body ?? ""));
				const verifier = body.get("code_verifier") ?? "";
				const secret = body.get("client_secret") ?? "";
				// The mock provider rejects an exchange without the verifier or the secret.
				if (!verifier || secret !== CLIENT_SECRET) {
					return new Response(JSON.stringify({ error: "missing verifier or secret" }), { status: 400 });
				}
				const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
				if (Buffer.from(digest).toString("base64url") !== challenge) {
					return new Response(JSON.stringify({ error: "verifier does not match the challenge" }), { status: 400 });
				}
				return new Response(JSON.stringify({ access_token: "pkce-token" }), { status: 200 });
			});
			try {
				const callback = await testRequest(`/api/token_vault/access/PkceTree/oauth/${integrationId}/callback`, {
					method: "POST",
					token,
					body: { code: "auth-code", state: startBody.state },
				});
				expect(callback.status).toBe(200);
				expect((await callback.json()).status).toBe("active");
			} finally {
				setAccessOAuthFetchForTests(null);
			}

			// A DB dump carries no client secret.
			const db = await getDB();
			const tables = ["token_vault_integration", "access_tree_oauth_state", "token_vault_user_credential"] as const;
			for (const table of tables) {
				const rows = await db.selectFrom(table).selectAll().execute();
				expect(JSON.stringify(rows).includes(CLIENT_SECRET)).toBe(false);
			}
		});

		test("F0-AC-8 · the step-up URL finishes the pending transaction after re-login", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			await addTree("ResumeTree", true, token);
			const added = await addOAuthIntegration("ResumeTree", "Resume OAuth", token);
			expect(added.status).toBe(201);
			const integrationId = (await added.json()).id;

			setAccessOAuthFetchForTests(async () =>
				new Response(JSON.stringify({ access_token: "resumed-token" }), { status: 200 }));
			try {
				const blocked = await testRequest(`/api/token_vault/access/ResumeTree/oauth/${integrationId}/start`, {
					token,
				});
				expect(blocked.status).toBe(403);
				const blockedBody = await blocked.json();
				expect(blockedBody.code).toBe("STEP_UP_REQUIRED");
				expect(blockedBody.authorize_url).toContain("prompt=login");
				expect(blockedBody.state).toBeTruthy();

				// After the step-up re-login the same pending transaction resumes.
				const fresh = await elevated(seed.masterUser.authServiceId);
				const resumed = await testRequest(`/api/token_vault/access/ResumeTree/oauth/${integrationId}/start`, {
					token: fresh,
				});
				expect(resumed.status).toBe(200);
				const resumedBody = await resumed.json();
				expect(resumedBody.state).toBe(blockedBody.state);

				const callback = await testRequest(`/api/token_vault/access/ResumeTree/oauth/${integrationId}/callback`, {
					method: "POST",
					token: fresh,
					body: { code: "auth-code", state: resumedBody.state },
				});
				expect(callback.status).toBe(200);
				expect((await callback.json()).status).toBe("active");
			} finally {
				setAccessOAuthFetchForTests(null);
			}
		});

		test("a vault error or an empty client secret sends no request and leaves the state unused", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			await addTree("SecretTree", false, token);
			const db = await getDB();

			async function pendingCallback(name: string) {
				const added = await addOAuthIntegration("SecretTree", name, token);
				expect(added.status).toBe(201);
				const integrationId = (await added.json()).id as string;
				const start = await testRequest(`/api/token_vault/access/SecretTree/oauth/${integrationId}/start`, {
					token,
				});
				expect(start.status).toBe(200);
				return { integrationId, state: (await start.json()).state as string };
			}

			const emptyPending = await pendingCallback("Empty secret");
			const thrownPending = await pendingCallback("Thrown secret");
			let calls = 0;
			setAccessOAuthFetchForTests(async () => {
				calls += 1;
				return new Response(JSON.stringify({ access_token: "should-not-run" }), { status: 200 });
			});
			const emptySecret: VaultReadResult = {
				id: "empty",
				orgId: seed.org.id,
				scopeId: "token-vault",
				entryType: "integration",
				key: "access:empty",
				envTypeId: "access",
				encryptedValue: Buffer.from(JSON.stringify({ secret: "" }), "utf8"),
				keyVersionId: "kv",
				version: 1,
				createdAt: "0",
				createdBy: seed.masterUser.id,
			};
			const kms = await KMSClient.getInstance();
			const read = spyOn(kms, "vaultRead");
			try {
				read.mockResolvedValueOnce(emptySecret);
				const empty = await testRequest(
					`/api/token_vault/access/SecretTree/oauth/${emptyPending.integrationId}/callback`,
					{ method: "POST", token, body: { code: "auth-code", state: emptyPending.state } },
				);
				expect(empty.status).toBe(422);
				expect((await empty.json()).code).toBe("ACCESS_OAUTH_FAILED");

				read.mockRejectedValueOnce(new Error("vault unavailable"));
				const thrown = await testRequest(
					`/api/token_vault/access/SecretTree/oauth/${thrownPending.integrationId}/callback`,
					{ method: "POST", token, body: { code: "auth-code", state: thrownPending.state } },
				);
				expect(thrown.status).toBe(422);
				expect((await thrown.json()).code).toBe("ACCESS_OAUTH_FAILED");
				expect(calls).toBe(0);
				for (const stateId of [emptyPending.state, thrownPending.state]) {
					const row = await db
						.selectFrom("access_tree_oauth_state")
						.select(["consumed_at"])
						.where("id", "=", stateId)
						.executeTakeFirst();
					expect(row?.consumed_at ?? null).toBeNull();
				}
			} finally {
				read.mockRestore();
				setAccessOAuthFetchForTests(null);
			}
		});
	});

	// ── NEW-8 ────────────────────────────────────────────────────────────
	describe("fixture: access-hardening", () => {
		test("list omits credential hint for a non-manager", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			await addTree("HintTree", false, token);
			await addHeaderIntegration("HintTree", token);

			const itemsFor = async (auth: string) => {
				const res = await testRequest("/api/token_vault/access", { token: auth, query: { q: "HintTree" } });
				expect(res.status).toBe(200);
				return (await res.json()).access_trees
					.flatMap((tree: { integrations: Array<Record<string, unknown>> }) => tree.integrations);
			};

			const managerItems = await itemsFor(await scoped(managerAuth));
			expect(managerItems.length).toBe(1);
			expect(managerItems[0].credential_hint).toBe("51c9");

			const viewerItems = await itemsFor(await scoped(viewerAuth));
			expect(viewerItems.length).toBe(1);
			expect("credential_hint" in viewerItems[0]).toBe(false);

			const managerGet = await testRequest("/api/token_vault/access/HintTree", {
				token: await scoped(managerAuth),
			});
			expect(managerGet.status).toBe(200);
			expect((await managerGet.json()).integrations[0].credential_hint).toBe("51c9");

			const viewerGet = await testRequest("/api/token_vault/access/HintTree", {
				token: await scoped(viewerAuth),
			});
			const viewerBody = await viewerGet.json();
			expect(viewerGet.status).toBe(200);
			expect(JSON.stringify(viewerBody).includes("credential_hint")).toBe(false);
			expect(JSON.stringify(viewerBody).includes(SECRET)).toBe(false);
		});

		test("human inject uses segment boundaries", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			await addTree("PathTree", false, token);
			const rows: Array<[string, string, string]> = [
				["Short", "/s", "short-secret-aa01"],
				["Service", "/service", "service-secret-bb02"],
				["Deep", "/service/deep", "deep-secret-cc03"],
			];
			for (const [name, pathPrefix, secret] of rows) {
				const res = await testRequest("/api/token_vault/access/PathTree/integrations", {
					method: "POST",
					token,
					body: {
						name,
						kind: "header",
						host: "api.paths.test",
						header_name: "X-Api-Key",
						path_prefix: pathPrefix,
						secret,
					},
				});
				expect(res.status).toBe(201);
			}

			const pick = async (path: string) => {
				const res = await testRequest("/api/token_vault/access/PathTree/inject", {
					method: "POST",
					token,
					body: { host: "api.paths.test", path },
				});
				expect(res.status).toBe(200);
				const body = await res.json();
				expect(body.matched).toBe(true);
				return body;
			};

			// `/s` does not select `/service`.
			const service = await pick("/service");
			expect(service.integration).toBe("Service");
			expect(service.headers["X-Api-Key"]).toBe("service-secret-bb02");

			// The longest covering prefix wins, same as the machine path.
			const nested = await pick("/service/deep/run");
			expect(nested.integration).toBe("Deep");

			const exact = await pick("/service/deep");
			expect(exact.integration).toBe("Deep");

			const short = await pick("/s/child");
			expect(short.integration).toBe("Short");
			expect(short.headers["X-Api-Key"]).toBe("short-secret-aa01");
		});

		test("dead approved status is not active", async () => {
			const key = await deviceKey();
			const db = await getDB();
			// `approved` is dead: 037 allows only `active` and `pending`. Drop the
			// check constraint to simulate a legacy row, then restore it.
			await sql`ALTER TABLE session_devices DROP CONSTRAINT IF EXISTS session_devices_approval_status_check`.execute(db);
			try {
				await insertDevice({
					directoryUserId: seed.masterUser.authServiceId,
					userId: seed.masterUser.id,
					jkt: key.jkt,
					approvalStatus: "approved",
				});
				const token = await cliToken(seed.masterUser.authServiceId, {
					jkt: key.jkt,
					clientId: config.ATRIUM_CLI_CLIENT_ID,
				});
				const url = "http://localhost/api/token_vault/access";
				const proof = await dpopProof({
					key: key.privateKey,
					jwk: key.jwk,
					method: "GET",
					url,
					accessToken: token,
				});
				const res = await testRequest("/api/token_vault/access", { token, headers: { DPoP: proof } });
				expect(res.status).toBe(403);
				expect((await res.json()).code).toBe("ACCESS_DEVICE_REQUIRED");
			} finally {
				await db.deleteFrom("session_devices").where("jkt", "=", key.jkt).execute();
				await sql`ALTER TABLE session_devices ADD CONSTRAINT session_devices_approval_status_check CHECK (approval_status IN ('active', 'pending'))`.execute(db);
			}
		});

		test("pending oauth state is unique per integration and user", async () => {
			const token = await scoped(seed.masterUser.authServiceId);
			await addTree("UniqueTree", false, token);
			const added = await addOAuthIntegration("UniqueTree", "Unique OAuth", token);
			expect(added.status).toBe(201);
			const integrationId = (await added.json()).id as string;

			// A second concurrent start reuses the pending transaction.
			const [first, second] = await Promise.all([
				testRequest(`/api/token_vault/access/UniqueTree/oauth/${integrationId}/start`, { token }),
				testRequest(`/api/token_vault/access/UniqueTree/oauth/${integrationId}/start`, { token }),
			]);
			expect(first.status).toBe(200);
			expect(second.status).toBe(200);
			const firstBody = await first.json();
			const secondBody = await second.json();
			expect(secondBody.state).toBe(firstBody.state);

			const db = await getDB();
			const pending = await db
				.selectFrom("access_tree_oauth_state")
				.select("id")
				.where("integration_id", "=", integrationId)
				.where("user_id", "=", seed.masterUser.id)
				.where("consumed_at", "is", null)
				.execute();
			expect(pending.length).toBe(1);
			expect(pending[0].id).toBe(firstBody.state);

			// The partial unique index on (integration_id, user_id) is what makes
			// the reuse safe: a second pending row cannot exist.
			const tree = await db
				.selectFrom("token_vault_access")
				.select("id")
				.where("org_id", "=", seed.org.id)
				.where("name", "=", "UniqueTree")
				.executeTakeFirstOrThrow();
			let code = "";
			try {
				await db.insertInto("access_tree_oauth_state").values({
					id: randomUUID(),
					org_id: seed.org.id,
					access_id: tree.id,
					integration_id: integrationId,
					user_id: seed.masterUser.id,
					code_verifier: "duplicate-pending-verifier",
					created_at: new Date(),
					expires_at: new Date(Date.now() + 600_000),
					consumed_at: null,
				}).execute();
			} catch (error) {
				code = String((error as { code?: string }).code ?? "");
			}
			expect(code).toBe("23505");
		});
	});
});
