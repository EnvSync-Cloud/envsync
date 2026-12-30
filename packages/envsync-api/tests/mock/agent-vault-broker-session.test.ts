import { createHash, randomUUID } from "node:crypto";

import { beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import {
	calculateJwkThumbprint,
	exportJWK,
	generateKeyPair,
	SignJWT,
	type JWK,
	type JWTHeaderParameters,
} from "jose";

import * as identity from "@/helpers/identity";
import { setProviderHostResolverForTests } from "@/helpers/provider-url";
import { DB } from "@/libs/db";
import { AccessTreeService } from "@/services/access-tree.service";
import { MachineIdentityService } from "@/services/machine-identity.service";
import { RoleService } from "@/services/role.service";
import { config } from "@/utils/env";
import { getDB, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";
import { signTestJwt, verifySignedTestJwt } from "../helpers/signed-jwt";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: verifySignedTestJwt,
}));

let seed: SeedOrgResult;
let device: { privateKey: CryptoKey; jwk: JWK; jkt: string };

async function makeDevice() {
	const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
	const jwk = await exportJWK(publicKey);
	const jkt = await calculateJwkThumbprint(jwk, "sha256");
	return { privateKey, jwk, jkt };
}

async function proofFor(method: string, path: string, accessToken: string) {
	const url = `http://localhost${path}`;
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(accessToken));
	return new SignJWT({
		htm: method,
		htu: url,
		jti: randomUUID(),
		ath: Buffer.from(digest).toString("base64url"),
	})
		.setProtectedHeader({
			alg: "ES256",
			typ: "dpop+jwt",
			jwk: device.jwk as JWTHeaderParameters["jwk"],
		})
		.setIssuedAt()
		.sign(device.privateKey);
}

function cliToken(extra: Record<string, unknown> = {}) {
	return signTestJwt(seed.masterUser.authServiceId, {
		scope: "openid email profile token_vault",
		client_id: config.ATRIUM_CLI_CLIENT_ID,
		cnf: { jkt: device.jkt },
		...extra,
	});
}

async function cliCall(method: string, path: string, body?: unknown, token?: string) {
	const access = token ?? (await cliToken());
	const proof = await proofFor(method, path, access);
	return testRequest(path, {
		method,
		token: access,
		headers: { DPoP: proof, Authorization: `DPoP ${access}` },
		body,
	});
}

async function identities() {
	const db = await DB.getInstance();
	return db.selectFrom("machine_identity").selectAll().where("org_id", "=", seed.org.id).execute();
}

/** Bind the tree to an app and allow inject/read at `/` so deny-by-default tests can still assert a 200 path. */
async function allowBrokerTree(accessName: string, identityId: string) {
	const db = await getDB();
	const tree = await db
		.selectFrom("token_vault_access")
		.select(["id", "app_id"])
		.where("org_id", "=", seed.org.id)
		.where("name", "=", accessName)
		.executeTakeFirstOrThrow();
	let projectId = tree.app_id;
	if (!projectId) {
		projectId = randomUUID();
		await db
			.insertInto("app")
			.values({
				id: projectId,
				org_id: seed.org.id,
				name: `Broker App ${accessName}`,
				description: "",
				enable_secrets: false,
				is_managed_secret: false,
				metadata: {},
				created_at: new Date(),
				updated_at: new Date(),
			})
			.execute();
		await db
			.updateTable("token_vault_access")
			.set({ app_id: projectId })
			.where("id", "=", tree.id)
			.execute();
	}
	const now = new Date();
	for (const action of ["inject", "read"] as const) {
		const already = await db
			.selectFrom("machine_identity_policy")
			.select("id")
			.where("identity_id", "=", identityId)
			.where("project_id", "=", projectId)
			.where("env_id", "=", "*")
			.where("path_prefix", "=", "/")
			.where("action", "=", action)
			.executeTakeFirst();
		if (already) continue;
		await db
			.insertInto("machine_identity_policy")
			.values({
				id: randomUUID(),
				org_id: seed.org.id,
				identity_id: identityId,
				project_id: projectId,
				env_id: "*",
				path_prefix: "/",
				action,
				created_by: seed.masterUser.id,
				created_at: now,
				updated_at: now,
			})
			.execute();
	}
}

describe.serial("broker agent sessions", () => {
	beforeAll(async () => {
		process.env.TOKEN_VAULT = "on";
		seed = await seedOrg();
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		device = await makeDevice();
		const manager = await signTestJwt(seed.masterUser.authServiceId, { scope: "token_vault" });
		const enabled = await testRequest("/api/token_vault/settings", {
			method: "PUT",
			token: manager,
			body: { enabled: true },
		});
		expect(enabled.status).toBe(200);
		const tree = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: manager,
			body: { name: "research-tooling", step_up_required: false },
		});
		if (tree.status !== 201) {
			throw new Error(`tree create ${tree.status} ${JSON.stringify(await tree.json())}`);
		}
		const other = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: manager,
			body: { name: "other-tree", step_up_required: false },
		});
		expect(other.status).toBe(201);
	}, 120000);

	test("auth login device registration does not create a machine identity", async () => {
		const token = await cliToken();
		const path = "/api/access/cli/session";
		const proof = await proofFor("POST", path, token);
		const res = await testRequest(path, {
			method: "POST",
			headers: { Authorization: `DPoP ${token}`, DPoP: proof },
		});
		expect(res.status).toBe(200);
		expect(await identities()).toHaveLength(0);
	});

	test("broker start creates one 15-minute dpop agent and returns no bearer secret", async () => {
		const before = Date.now();
		const res = await cliCall("POST", "/api/machine_vault/broker-sessions", {
			access: "research-tooling",
		});
		const body = await res.json();
		expect(res.status).toBe(200);
		expect(body.token).toBeUndefined();
		expect(body.name).toBe("CLI");
		expect(body.id).toBeString();
		const expires = new Date(body.expires_at).getTime();
		expect(expires - before).toBeGreaterThan(14 * 60 * 1000);
		expect(expires - before).toBeLessThanOrEqual(15 * 60 * 1000 + 2000);
		const rows = await identities();
		expect(rows).toHaveLength(1);
		expect(rows[0]?.credential).toBe("dpop");
		expect(rows[0]?.device_key_hash).toBe(device.jkt);
		expect(rows[0]?.access_name).toBe("research-tooling");
		expect(rows[0]?.token_hash).not.toContain("miv1");
	});

	test("the same tree refreshes one row and another tree gets its own row", async () => {
		const first = (await identities()).find(row => row.access_name === "research-tooling");
		const again = await cliCall("POST", "/api/machine_vault/broker-sessions", {
			access: "research-tooling",
		});
		expect(again.status).toBe(200);
		expect((await again.json()).id).toBe(first?.id);
		const second = await cliCall("POST", "/api/machine_vault/broker-sessions", {
			access: "other-tree",
		});
		expect(second.status).toBe(200);
		const secondBody = await second.json();
		expect(secondBody.id).not.toBe(first?.id);
		const rows = await identities();
		expect(rows).toHaveLength(2);
		expect(rows.filter(row => row.device_key_hash === device.jkt)).toHaveLength(2);
	});

	test("opening an active dpop row moves expiry forward", async () => {
		const db = await getDB();
		const row = (await identities()).find(item => item.access_name === "research-tooling");
		expect(row?.status).toBe("active");
		expect(row?.revoked_at).toBeNull();
		const pulledBack = new Date(Date.now() + 30_000);
		await db
			.updateTable("machine_identity")
			.set({
				token_expires_at: pulledBack,
				status: "active",
				revoked_at: null,
				updated_at: new Date(),
			})
			.where("id", "=", row!.id)
			.execute();

		const opened = await cliCall("POST", "/api/machine_vault/broker-sessions", {
			access: "research-tooling",
		});
		expect(opened.status).toBe(200);
		const body = await opened.json<{ id: string; expires_at: string }>();
		expect(body.id).toBe(row!.id);
		const after = (await identities()).find(item => item.id === row!.id);
		expect(after?.status).toBe("active");
		expect(after?.revoked_at).toBeNull();
		expect(new Date(after!.token_expires_at).getTime()).toBeGreaterThan(pulledBack.getTime());
		expect(new Date(body.expires_at).getTime()).toBeGreaterThan(pulledBack.getTime());
	});

	test("env and inject before a session are denied and stay denied until a policy exists", async () => {
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: await signTestJwt(seed.masterUser.authServiceId, { scope: "token_vault" }),
			body: { name: "fresh-tree", step_up_required: false },
		});
		expect(created.status).toBe(201);
		const blocked = await cliCall("POST", "/api/token_vault/access/fresh-tree/env", {});
		expect(blocked.status).toBe(403);
		expect((await blocked.json()).code).toBe("BROKER_SESSION_REQUIRED");

		const opened = await cliCall("POST", "/api/machine_vault/broker-sessions", {
			access: "fresh-tree",
		});
		expect(opened.status).toBe(200);
		const openedBody = await opened.json();
		const env = await cliCall("POST", "/api/token_vault/access/fresh-tree/env", {});
		expect(env.status).toBe(403);
		const envBody = await env.json();
		expect(envBody.code).toBe("MACHINE_POLICY_DENIED");
		expect(envBody.reason).toBe("no_policies");
		const inject = await cliCall("POST", "/api/token_vault/access/fresh-tree/inject", {
			host: "api.fixture.test",
			path: "/",
		});
		expect(inject.status).toBe(403);
		const injectBody = await inject.json();
		expect(injectBody.code).toBe("MACHINE_POLICY_DENIED");
		expect(injectBody.reason).toBe("no_policies");
		const db = await getDB();
		const denials = await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("identity_id", "=", openedBody.id)
			.where("decision", "=", "deny")
			.where("reason", "=", "no_policies")
			.execute();
		expect(denials.length).toBeGreaterThanOrEqual(2);

		const untouched = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: await signTestJwt(seed.masterUser.authServiceId, { scope: "token_vault" }),
			body: { name: "untouched-tree", step_up_required: false },
		});
		expect(untouched.status).toBe(201);
		const other = await cliCall("POST", "/api/token_vault/access/untouched-tree/env", {});
		expect(other.status).toBe(403);
		expect((await other.json()).code).toBe("BROKER_SESSION_REQUIRED");
	});

	test("a dashboard policy allows matching inject and denies the rest", async () => {
		const db = await getDB();
		const row = (await identities()).find(item => item.access_name === "fresh-tree");
		expect(row?.id).toBeString();
		const projectId = randomUUID();
		await db
			.insertInto("app")
			.values({
				id: projectId,
				org_id: seed.org.id,
				name: "Broker App",
				description: "",
				enable_secrets: false,
				is_managed_secret: false,
				metadata: {},
				created_at: new Date(),
				updated_at: new Date(),
			})
			.execute();
		await db
			.updateTable("token_vault_access")
			.set({ app_id: projectId })
			.where("org_id", "=", seed.org.id)
			.where("name", "=", "fresh-tree")
			.execute();
		await db
			.insertInto("machine_identity_policy")
			.values({
				id: randomUUID(),
				org_id: seed.org.id,
				identity_id: row!.id,
				project_id: projectId,
				env_id: "*",
				path_prefix: "/allowed",
				action: "inject",
				created_by: seed.masterUser.id,
				created_at: new Date(),
				updated_at: new Date(),
			})
			.execute();
		const denied = await cliCall("POST", "/api/token_vault/access/fresh-tree/inject", {
			host: "api.fixture.test",
			path: "/other",
		});
		expect(denied.status).toBe(403);
		expect((await denied.json()).code).toBe("MACHINE_POLICY_DENIED");
		const allowed = await cliCall("POST", "/api/token_vault/access/fresh-tree/inject", {
			host: "api.fixture.test",
			path: "/allowed",
		});
		expect(allowed.status).toBe(200);
	});

	test("an expired agent is 401 and whoami still succeeds", async () => {
		const db = await getDB();
		await db
			.updateTable("machine_identity")
			.set({ token_expires_at: new Date(Date.now() - 1000) })
			.where("org_id", "=", seed.org.id)
			.where("access_name", "=", "research-tooling")
			.execute();
		const inject = await cliCall("POST", "/api/token_vault/access/research-tooling/inject", {
			host: "api.fixture.test",
			path: "/allowed",
		});
		expect(inject.status).toBe(401);
		expect((await inject.json()).code).toBe("MACHINE_TOKEN_EXPIRED");
		const token = await cliToken();
		const proof = await proofFor("GET", "/api/auth/me", token);
		const who = await testRequest("/api/auth/me", {
			token,
			headers: { DPoP: proof, Authorization: `DPoP ${token}` },
		});
		expect(who.status).toBe(200);
	});

	test("revoke denies the next inject and a later broker start stays revoked", async () => {
		const row = (await identities()).find(item => item.access_name === "research-tooling");
		await MachineIdentityService.revoke(
			{
				userId: seed.masterUser.id,
				orgId: seed.org.id,
				authType: "user",
				directoryUserId: seed.masterUser.authServiceId,
				deviceJkt: device.jkt,
				clientId: config.ATRIUM_WEB_CLIENT_ID,
				elevatedUntil: new Date(Date.now() + 60_000),
			},
			row!.id,
		);
		const revoked = (await identities()).find(item => item.id === row!.id);
		expect(revoked?.status).toBe("revoked");
		expect(revoked?.revoked_at).toBeTruthy();
		const revokedAt = new Date(revoked!.revoked_at!).getTime();
		const denied = await cliCall("POST", "/api/token_vault/access/research-tooling/inject", {
			host: "api.fixture.test",
			path: "/allowed",
		});
		expect(denied.status).toBe(401);
		expect((await denied.json()).code).toBe("MACHINE_IDENTITY_REVOKED");
		const restarted = await cliCall("POST", "/api/machine_vault/broker-sessions", {
			access: "research-tooling",
		});
		expect(restarted.status).toBe(401);
		expect((await restarted.json()).code).toBe("MACHINE_IDENTITY_REVOKED");
		const after = (await identities()).find(item => item.id === row!.id);
		expect(after?.status).toBe("revoked");
		expect(new Date(after!.revoked_at!).getTime()).toBe(revokedAt);
		const stillDenied = await cliCall("POST", "/api/token_vault/access/research-tooling/inject", {
			host: "api.fixture.test",
			path: "/allowed",
		});
		expect(stillDenied.status).toBe(401);
		expect((await stillDenied.json()).code).toBe("MACHINE_IDENTITY_REVOKED");
	});

	test("a revoked dpop row is not resurrected by broker open", async () => {
		const manager = await signTestJwt(seed.masterUser.authServiceId, { scope: "token_vault" });
		const tree = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: manager,
			body: { name: "revoked-stick", step_up_required: false },
		});
		expect(tree.status).toBe(201);
		const db = await getDB();
		const revokedAt = new Date("2026-12-01T00:00:00.000Z");
		const expiresAt = new Date("2026-12-01T00:15:00.000Z");
		const id = randomUUID();
		await db
			.insertInto("machine_identity")
			.values({
				id,
				org_id: seed.org.id,
				name: "CLI",
				kind: "agent",
				client_id: randomUUID(),
				device_key: "revoked-device-key",
				device_key_hash: device.jkt,
				device_key_hint: device.jkt.slice(0, 8),
				token_hash: "revoked-stick-hash",
				token_expires_at: expiresAt,
				token_lifetime_seconds: 900,
				credential: "dpop",
				access_name: "revoked-stick",
				status: "revoked",
				revoked_at: revokedAt,
				revoked_by: seed.masterUser.id,
				created_by: seed.masterUser.id,
				created_at: revokedAt,
				updated_at: revokedAt,
			})
			.execute();

		const opened = await cliCall("POST", "/api/machine_vault/broker-sessions", {
			access: "revoked-stick",
		});
		expect(opened.status).toBe(401);
		expect((await opened.json()).code).toBe("MACHINE_IDENTITY_REVOKED");
		const after = await db
			.selectFrom("machine_identity")
			.selectAll()
			.where("id", "=", id)
			.executeTakeFirstOrThrow();
		expect(after.status).toBe("revoked");
		expect(new Date(after.revoked_at!).getTime()).toBe(revokedAt.getTime());
		expect(new Date(after.token_expires_at).getTime()).toBe(expiresAt.getTime());
		expect(after.token_hash).toBe("revoked-stick-hash");
	});

	test("a browser manager call does not use the broker agent path", async () => {
		const manager = await signTestJwt(seed.masterUser.authServiceId, {
			scope: "token_vault",
			elevated_until: Math.floor(Date.now() / 1000) + 300,
		});
		const res = await testRequest("/api/token_vault/access/missing-browser-tree/env", {
			method: "POST",
			token: manager,
			body: {},
		});
		const body = await res.json();
		expect(body.code).not.toBe("BROKER_SESSION_REQUIRED");
		expect(res.status).not.toBe(401);
	});

	test("a CLI caller without a device key is rejected on env and inject", async () => {
		const unbound = {
			userId: seed.masterUser.id,
			orgId: seed.org.id,
			authType: "user",
			directoryUserId: seed.masterUser.authServiceId,
			clientId: config.ATRIUM_CLI_CLIENT_ID,
			deviceJkt: "",
			scopes: ["token_vault"],
			elevatedUntil: new Date(Date.now() + 60_000),
		};
		for (const call of [
			() => AccessTreeService.env(unbound, "fresh-tree"),
			() =>
				AccessTreeService.inject(unbound, "fresh-tree", { host: "api.fixture.test", path: "/" }),
		]) {
			let caught: unknown;
			try {
				await call();
			} catch (error) {
				caught = error;
			}
			expect(caught).toBeInstanceOf(Error);
			const err = caught as { statusCode?: number; code?: string };
			expect(err.statusCode).toBe(403);
			expect(err.code).toBe("BROKER_CLIENT_REQUIRED");
		}
		// Over HTTP the auth middleware refuses the same token earlier.
		const noCnf = await signTestJwt(seed.masterUser.authServiceId, {
			scope: "openid email profile token_vault",
			client_id: config.ATRIUM_CLI_CLIENT_ID,
		});
		const res = await testRequest("/api/token_vault/access/fresh-tree/env", {
			method: "POST",
			token: noCnf,
			body: {},
		});
		expect(res.status).toBe(401);
		expect((await res.json()).code).toBe("DPOP_REQUIRED");
	});

	test("a broker inject that matches an OAuth integration writes the allow audit row", async () => {
		const manager = await signTestJwt(seed.masterUser.authServiceId, {
			scope: "token_vault",
			elevated_until: Math.floor(Date.now() / 1000) + 300,
		});
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: manager,
			body: { name: "oauth-tree", step_up_required: false },
		});
		expect(created.status).toBe(201);
		setProviderHostResolverForTests(async () => ["93.184.216.34"]);
		const added = await testRequest("/api/token_vault/access/oauth-tree/integrations", {
			method: "POST",
			token: manager,
			body: {
				name: "OAuth API",
				kind: "oauth",
				host: "api.oauth.test",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				oauth_authorize_url: "https://accounts.provider.test/authorize",
				oauth_token_url: "https://accounts.provider.test/token",
				oauth_scopes: "repo",
				oauth_client_id: "client-1",
				oauth_client_secret: "oauth-client-secret-test",
			},
		});
		expect(added.status).toBe(201);
		setProviderHostResolverForTests(null);
		const opened = await cliCall("POST", "/api/machine_vault/broker-sessions", {
			access: "oauth-tree",
		});
		expect(opened.status).toBe(200);
		const agentId = (await opened.json()).id as string;
		await allowBrokerTree("oauth-tree", agentId);
		const db = await getDB();
		const allows = () =>
			db
				.selectFrom("machine_identity_audit")
				.selectAll()
				.where("identity_id", "=", agentId)
				.where("decision", "=", "allow")
				.where("action", "=", "machine_identity_inject")
				.execute();
		const before = (await allows()).length;
		const inject = await cliCall("POST", "/api/token_vault/access/oauth-tree/inject", {
			host: "api.oauth.test",
			path: "/",
		});
		expect(inject.status).toBe(200);
		expect((await inject.json()).matched).toBe(true);
		expect((await allows()).length).toBe(before + 1);
	});

	test("concurrent broker starts for the same tree share one row", async () => {
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: await signTestJwt(seed.masterUser.authServiceId, { scope: "token_vault" }),
			body: { name: "race-tree", step_up_required: false },
		});
		expect(created.status).toBe(201);
		const responses = await Promise.all(
			Array.from({ length: 4 }, () =>
				cliCall("POST", "/api/machine_vault/broker-sessions", { access: "race-tree" }),
			),
		);
		const ids = new Set<string>();
		for (const res of responses) {
			expect(res.status).toBe(200);
			ids.add((await res.json()).id);
		}
		expect(ids.size).toBe(1);
		const rows = (await identities()).filter(row => row.access_name === "race-tree");
		expect(rows).toHaveLength(1);
	});

	test("a protected tree completes step-up only for the initiating CLI device key", async () => {
		const registerToken = await cliToken();
		const registerPath = "/api/access/cli/session";
		const registerProof = await proofFor("POST", registerPath, registerToken);
		const registered = await testRequest(registerPath, {
			method: "POST",
			headers: { Authorization: `DPoP ${registerToken}`, DPoP: registerProof },
		});
		expect(registered.status).toBe(200);

		const treeName = "step-up-tree";
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: await signTestJwt(seed.masterUser.authServiceId, { scope: "token_vault" }),
			body: { name: treeName, step_up_required: true },
		});
		expect(created.status).toBe(201);

		const deviceCode = "http-cli-device-code";
		const issuer = new URL(identity.publicTokenEndpoint()).origin;
		const verification = `${issuer}/device?user_code=ABCD-EFGH`;
		const startDevice = spyOn(identity, "startCliStepUpDeviceAuthorization").mockImplementation(
			async () => ({
				device_code: deviceCode,
				user_code: "ABCD-EFGH",
				verification_uri: `${issuer}/device`,
				verification_uri_complete: verification,
				expires_in: 600,
				interval: 5,
				client_id: config.ATRIUM_CLI_CLIENT_ID,
				token_endpoint: "https://auth.example/oauth/token",
			}),
		);
		const exchange = spyOn(identity, "exchangeAuthorizationCode").mockImplementation(async () => {
			throw new Error("browser exchange must not run for a CLI challenge");
		});
		try {
			const opened = await cliCall("POST", "/api/machine_vault/broker-sessions", {
				access: treeName,
			});
			const challenge = await opened.json<{
				code: string;
				authorize_url: string;
				state: string;
				device_code: string;
				user_code: string;
				client_id: string;
				token_url: string;
				interval: number;
			}>();
			expect(opened.status).toBe(403);
			expect(challenge.code).toBe("STEP_UP_REQUIRED");
			expect(challenge.authorize_url).toBe(verification);
			expect(challenge.authorize_url).not.toContain("response_type=code");
			expect(challenge.device_code).toBe(deviceCode);
			expect(challenge.user_code).toBe("ABCD-EFGH");
			expect(challenge.client_id).toBe(config.ATRIUM_CLI_CLIENT_ID);
			expect(challenge.token_url).toBe(identity.publicTokenEndpoint());
			expect(challenge.token_url).not.toContain("auth.example");
			expect(challenge.interval).toBe(5);

			const db = await getDB();
			const pending = await db
				.selectFrom("step_up_oauth_state")
				.selectAll()
				.where("state", "=", challenge.state)
				.executeTakeFirst();
			expect(pending?.session_key).toBe(device.jkt);
			expect(pending?.device_code_hash).toBe(createHash("sha256").update(deviceCode).digest("hex"));
			expect(pending?.consumed_at ?? null).toBeNull();

			const browserToken = await signTestJwt(seed.masterUser.authServiceId, {
				scope: "openid email profile",
				cnf: { jkt: "browser-jkt-not-the-cli" },
			});
			const browserExchange = await testRequest("/api/machine_vault/step-up/exchange", {
				method: "POST",
				token: browserToken,
				body: { code: "ok:browser", state: challenge.state, dpop_proof: "unused" },
			});
			expect(browserExchange.status).toBe(403);
			expect((await browserExchange.json<{ code: string }>()).code).toBe("STEP_UP_USER_MISMATCH");
			expect(exchange).not.toHaveBeenCalled();

			const browserComplete = await testRequest("/api/machine_vault/step-up/cli", {
				method: "POST",
				token: browserToken,
				body: { state: challenge.state, device_code: deviceCode, access_token: "aaa.bbb.ccc" },
			});
			expect(browserComplete.status).toBe(403);
			expect((await browserComplete.json<{ code: string }>()).code).toBe("STEP_UP_CLIENT_MISMATCH");

			const wrongKey = await cliCall("POST", "/api/machine_vault/step-up/cli", {
				state: challenge.state,
				device_code: deviceCode,
				access_token: await signTestJwt(seed.masterUser.authServiceId, {
					scope: "openid email profile step_up",
					client_id: config.ATRIUM_CLI_CLIENT_ID,
					cnf: { jkt: "other-cli-jkt" },
				}),
			});
			expect(wrongKey.status).toBe(403);
			expect((await wrongKey.json<{ code: string }>()).code).toBe("STEP_UP_USER_MISMATCH");
			const stillPending = await db
				.selectFrom("step_up_oauth_state")
				.select(["consumed_at", "session_key"])
				.where("state", "=", challenge.state)
				.executeTakeFirst();
			expect(stillPending?.consumed_at ?? null).toBeNull();
			expect(stillPending?.session_key).toBe(device.jkt);

			const completed = await cliCall("POST", "/api/machine_vault/step-up/cli", {
				state: challenge.state,
				device_code: deviceCode,
				access_token: await signTestJwt(seed.masterUser.authServiceId, {
					scope: "openid email profile step_up",
					client_id: config.ATRIUM_CLI_CLIENT_ID,
					cnf: { jkt: device.jkt },
				}),
			});
			expect(completed.status).toBe(200);
			expect(
				Date.parse((await completed.json<{ elevated_until: string }>()).elevated_until),
			).toBeGreaterThan(Date.now());
			const elevations = await db
				.selectFrom("step_up_elevation")
				.select(["session_key"])
				.where("org_id", "=", seed.org.id)
				.where("directory_user_id", "=", seed.masterUser.authServiceId)
				.where("elevated_until", ">", new Date())
				.execute();
			expect(elevations.map(row => row.session_key)).toEqual([device.jkt]);

			const again = await cliCall("POST", "/api/machine_vault/broker-sessions", {
				access: treeName,
			});
			expect(again.status).toBe(200);

			const replay = await cliCall("POST", "/api/machine_vault/step-up/cli", {
				state: challenge.state,
				device_code: deviceCode,
				access_token: await signTestJwt(seed.masterUser.authServiceId, {
					scope: "openid email profile step_up",
					client_id: config.ATRIUM_CLI_CLIENT_ID,
					cnf: { jkt: device.jkt },
				}),
			});
			expect(replay.status).toBe(400);
			expect((await replay.json<{ code: string }>()).code).toBe("STEP_UP_STATE_INVALID");
		} finally {
			startDevice.mockRestore();
			exchange.mockRestore();
		}
	});

	test("dropping configure_token_vault forbids inject and env on the open broker device", async () => {
		const manager = await seedUser(seed.org.id, seed.roles.manager.id);
		setupUserOrgTuples(manager.id, seed.org.id, { can_view: true });
		const managerDevice = await makeDevice();
		const tokenFor = () =>
			signTestJwt(manager.authServiceId, {
				scope: "openid email profile token_vault",
				client_id: config.ATRIUM_CLI_CLIENT_ID,
				cnf: { jkt: managerDevice.jkt },
			});
		const call = async (method: string, path: string, body?: unknown) => {
			const access = await tokenFor();
			const url = `http://localhost${path}`;
			const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(access));
			const proof = await new SignJWT({
				htm: method,
				htu: url,
				jti: randomUUID(),
				ath: Buffer.from(digest).toString("base64url"),
			})
				.setProtectedHeader({
					alg: "ES256",
					typ: "dpop+jwt",
					jwk: managerDevice.jwk as JWTHeaderParameters["jwk"],
				})
				.setIssuedAt()
				.sign(managerDevice.privateKey);
			return testRequest(path, {
				method,
				token: access,
				headers: { DPoP: proof, Authorization: `DPoP ${access}` },
				body,
			});
		};

		const registered = await call("POST", "/api/access/cli/session");
		expect(registered.status).toBe(200);

		const treeName = "demoted-broker-tree";
		const created = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: await signTestJwt(seed.masterUser.authServiceId, { scope: "token_vault" }),
			body: { name: treeName, step_up_required: false },
		});
		expect(created.status).toBe(201);

		const opened = await call("POST", "/api/machine_vault/broker-sessions", { access: treeName });
		expect(opened.status).toBe(200);
		const openedBody = await opened.json();
		await allowBrokerTree(treeName, openedBody.id as string);
		const before = await call("POST", `/api/token_vault/access/${treeName}/env`, {});
		expect(before.status).toBe(200);

		const db = await getDB();
		await db
			.updateTable("users")
			.set({ role_id: seed.roles.viewer.id })
			.where("id", "=", manager.id)
			.execute();
		const role = await db
			.selectFrom("users")
			.select("role_id")
			.where("id", "=", manager.id)
			.executeTakeFirstOrThrow();
		expect(role.role_id).toBe(seed.roles.viewer.id);
		expect(await RoleService.checkPermission(role.role_id, "can_view")).toBe(true);
		expect(await RoleService.checkPermission(role.role_id, "configure_token_vault")).toBe(false);

		const inject = await call("POST", `/api/token_vault/access/${treeName}/inject`, {
			host: "api.fixture.test",
			path: "/",
		});
		expect(inject.status).toBe(403);
		expect((await inject.json()).code).toBe("ACCESS_MANAGER_ROLE_REQUIRED");
		const env = await call("POST", `/api/token_vault/access/${treeName}/env`, {});
		expect(env.status).toBe(403);
		expect((await env.json()).code).toBe("ACCESS_MANAGER_ROLE_REQUIRED");
	});

	test("two groups isolate inject hosts and env names on the same device", async () => {
		const manager = await signTestJwt(seed.masterUser.authServiceId, { scope: "token_vault" });
		const research = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: manager,
			body: { name: "Research Group", step_up_required: false },
		});
		expect(research.status).toBe(201);
		const coding = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: manager,
			body: { name: "Coding Agent Group", step_up_required: false },
		});
		expect(coding.status).toBe(201);

		const firecrawl = await testRequest("/api/token_vault/access/Research%20Group/integrations", {
			method: "POST",
			token: manager,
			body: {
				name: "Firecrawl",
				kind: "header",
				host: "api.firecrawl.dev",
				header_name: "Authorization",
				header_prefix: "Bearer ",
				env_name: "FIRECRAWL_API_KEY",
				secret: "fc-group-secret-91ab",
			},
		});
		expect(firecrawl.status).toBe(201);
		const github = await testRequest(
			"/api/token_vault/access/Coding%20Agent%20Group/integrations",
			{
				method: "POST",
				token: manager,
				body: {
					name: "GitHub",
					kind: "header",
					host: "api.github.com",
					header_name: "Authorization",
					header_prefix: "Bearer ",
					env_name: "GITHUB_TOKEN",
					secret: "gh-group-secret-77cd",
				},
			},
		);
		expect(github.status).toBe(201);

		const researchSession = await cliCall("POST", "/api/machine_vault/broker-sessions", {
			access: "Research Group",
		});
		expect(researchSession.status).toBe(200);
		const researchSessionBody = await researchSession.json();
		expect(researchSessionBody.token).toBeUndefined();
		await allowBrokerTree("Research Group", researchSessionBody.id as string);

		const matched = await cliCall("POST", "/api/token_vault/access/Research%20Group/inject", {
			host: "api.firecrawl.dev",
			path: "/",
		});
		expect(matched.status).toBe(200);
		expect((await matched.json()).matched).toBe(true);

		const unmatched = await cliCall("POST", "/api/token_vault/access/Research%20Group/inject", {
			host: "api.github.com",
			path: "/",
		});
		expect(unmatched.status).toBe(200);
		expect((await unmatched.json()).matched).toBe(false);

		const researchEnv = await cliCall("POST", "/api/token_vault/access/Research%20Group/env", {});
		expect(researchEnv.status).toBe(200);
		const researchEnvBody = await researchEnv.json();
		expect(researchEnvBody.env.FIRECRAWL_API_KEY).toBe("fc-group-secret-91ab");
		expect(researchEnvBody.env.GITHUB_TOKEN).toBeUndefined();

		const codingSession = await cliCall("POST", "/api/machine_vault/broker-sessions", {
			access: "Coding Agent Group",
		});
		expect(codingSession.status).toBe(200);
		const codingSessionBody = await codingSession.json();
		await allowBrokerTree("Coding Agent Group", codingSessionBody.id as string);
		const codingEnv = await cliCall(
			"POST",
			"/api/token_vault/access/Coding%20Agent%20Group/env",
			{},
		);
		expect(codingEnv.status).toBe(200);
		const codingEnvBody = await codingEnv.json();
		expect(codingEnvBody.env.GITHUB_TOKEN).toBe("gh-group-secret-77cd");
		expect(codingEnvBody.env.FIRECRAWL_API_KEY).toBeUndefined();

		const rows = (await identities()).filter(
			row => row.access_name === "Research Group" || row.access_name === "Coding Agent Group",
		);
		expect(rows).toHaveLength(2);
		expect(rows.every(row => row.device_key_hash === device.jkt)).toBe(true);
		expect(rows.every(row => row.credential === "dpop")).toBe(true);
	});
});
