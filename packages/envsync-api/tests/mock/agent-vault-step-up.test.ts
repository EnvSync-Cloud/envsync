import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import {
	calculateJwkThumbprint,
	exportJWK,
	generateKeyPair,
	SignJWT,
	type JWK,
	type JWTHeaderParameters,
} from "jose";

import * as identity from "@/helpers/identity";
import { DB } from "@/libs/db";
import { StepUpService } from "@/services/step-up.service";
import type { TokenVaultCaller } from "@/services/token-vault.service";
import { signTestJwt, verifySignedTestJwt } from "../helpers/signed-jwt";
import { seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";
import { config } from "@/utils/env";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: verifySignedTestJwt,
}));

let seed: SeedOrgResult;
let other: { id: string; token: string; authServiceId: string };
let exchange: ReturnType<typeof spyOn<typeof identity, "exchangeAuthorizationCode">> | undefined;

function deviceKey() {
	const { publicKey } = generateKeyPairSync("ed25519");
	return publicKey.export({ type: "spki", format: "der" }).toString("base64");
}

const device = deviceKey();
let deviceJkt = "";
let proofKey: CryptoKey | undefined;
let proofJwk: JWK | undefined;

async function adminToken(elevated = false) {
	const exp = Math.floor(Date.now() / 1000) + 15 * 60;
	return signTestJwt(seed.masterUser.authServiceId, {
		scope: "openid email profile",
		cnf: { jkt: deviceJkt },
		...(elevated ? { elevated_until: exp } : {}),
	});
}

async function unboundToken() {
	return signTestJwt(seed.masterUser.authServiceId, {
		scope: "openid email profile",
	});
}

async function tokenEndpointProof() {
	if (!proofKey || !proofJwk) throw new Error("device key was not created");
	return new SignJWT({
		htm: "POST",
		htu: identity.publicTokenEndpoint(),
		jti: randomUUID(),
	})
		.setProtectedHeader({
			alg: "ES256",
			typ: "dpop+jwt",
			jwk: proofJwk as JWTHeaderParameters["jwk"],
		})
		.setIssuedAt()
		.sign(proofKey);
}

function boundCaller(sessionKey: string | undefined): TokenVaultCaller {
	return {
		userId: seed.masterUser.id,
		orgId: seed.org.id,
		authType: "user",
		directoryUserId: seed.masterUser.authServiceId,
		deviceJkt: sessionKey,
	};
}

function expectAuthorizeUrl(value: string) {
	const url = new URL(value);
	expect(url.pathname).toBe("/oauth/authorize");
	expect(url.searchParams.get("client_id")).toBe("envsync-web");
	expect(url.searchParams.get("response_type")).toBe("code");
	expect(url.searchParams.get("redirect_uri")).toBe("http://app.lvh.me:8001/auth/callback");
	expect(url.searchParams.get("state")).toMatch(/^su_[A-Za-z0-9_-]{32,}$/);
	expect(url.searchParams.get("prompt")).toBe("login");
	expect(url.searchParams.get("max_age")).toBe("0");
	expect(url.searchParams.get("scope")).toBe("openid email profile step_up");
	return url.searchParams.get("state") ?? "";
}

async function stateRow(state: string) {
	const db = await DB.getInstance();
	return db.selectFrom("step_up_oauth_state").selectAll().where("state", "=", state).executeTakeFirst();
}

async function emptySessionStates() {
	const db = await DB.getInstance();
	const rows = await db
		.selectFrom("step_up_oauth_state")
		.select("state")
		.where("user_id", "=", seed.masterUser.id)
		.where("session_key", "=", "")
		.execute();
	return rows.length;
}

async function elevationRows() {
	const db = await DB.getInstance();
	return db
		.selectFrom("step_up_elevation")
		.selectAll()
		.where("user_id", "=", seed.masterUser.id)
		.execute();
}

async function begin(token: string, returnPath?: string) {
	return testRequest("/api/machine_vault/step-up", {
		method: "POST",
		token,
		body: returnPath === undefined ? {} : { return_path: returnPath },
	});
}

async function exchangeCode(token: string, state: string, code: string, proof = false) {
	return testRequest("/api/machine_vault/step-up/exchange", {
		method: "POST",
		token,
		body: {
			code,
			state,
			...(proof ? { dpop_proof: await tokenEndpointProof() } : {}),
		},
	});
}

async function createIdentity(token: string, name: string) {
	return testRequest("/api/machine_vault/identities", {
		method: "POST",
		token,
		body: { name, kind: "agent", device_key: device },
	});
}

describe.serial("agent vault browser step-up", () => {
	beforeAll(async () => {
		const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
		proofKey = privateKey;
		proofJwk = await exportJWK(publicKey);
		deviceJkt = await calculateJwkThumbprint(proofJwk, "sha256");
		seed = await seedOrg();
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		other = await seedUser(seed.org.id, seed.roles.master.id, { fullName: "Other Admin" });
		exchange = spyOn(identity, "exchangeAuthorizationCode").mockImplementation(async (code: string) => {
			const steppedUp = code.startsWith("ok:") || code.startsWith("other:") || code.startsWith("noscope:") || code.startsWith("client:");
			if (!steppedUp) {
				return {
					access_token: `mock-access-token-${code}`,
					id_token: `mock-id-token-${code}`,
					refresh_token: `mock-refresh-token-${code}`,
					expires_in: 900,
					refresh_expires_in: 86400,
				};
			}
			let sub = seed.masterUser.authServiceId;
			let scope = "openid email profile step_up";
			let clientId = "envsync-web";
			if (code.startsWith("other:")) sub = "atrium-other-user";
			if (code.startsWith("noscope:")) scope = "openid email profile";
			if (code.startsWith("client:")) clientId = "envsync-cli";
			return {
				access_token: await signTestJwt(sub, { scope, client_id: clientId }),
				expires_in: 900,
				token_type: "Bearer",
			};
		});
	}, 120000);

	afterAll(() => {
		exchange?.mockRestore();
	});

	test("step-up routes reject an unauthenticated caller", async () => {
		const start = await testRequest("/api/machine_vault/step-up", { method: "POST", body: {} });
		expect(start.status).toBe(401);
		expect((await start.json<{ code: string }>()).code).toBe("AUTH_MISSING");

		const done = await testRequest("/api/machine_vault/step-up/exchange", {
			method: "POST",
			body: { code: "abc", state: `su_${"b".repeat(43)}` },
		});
		expect(done.status).toBe(401);
		expect((await done.json<{ code: string }>()).code).toBe("AUTH_MISSING");
	});

	test("creating an identity without elevation returns a full authorize url and stores state", async () => {
		const denied = await createIdentity(await adminToken(false), "needs-step-up");
		expect(denied.status).toBe(403);
		const body = await denied.json<{ code: string; authorize_url: string }>();
		expect(body.code).toBe("STEP_UP_REQUIRED");
		const state = expectAuthorizeUrl(body.authorize_url);
		const row = await stateRow(state);
		expect(row?.user_id).toBe(seed.masterUser.id);
		expect(row?.org_id).toBe(seed.org.id);
		expect(row?.directory_user_id).toBe(seed.masterUser.authServiceId);
		expect(row?.session_key).toBe(deviceJkt);
		expect(row?.consumed_at).toBeNull();
		expect(row?.return_path).toBe("/org/agent-access");
	});

	test("missing, unknown, and expired states fail closed", async () => {
		const token = await adminToken(false);
		const missing = await exchangeCode(token, "", "missing-code");
		expect(missing.status).toBe(400);
		expect((await missing.json<{ code: string }>()).code).toBe("STEP_UP_STATE_INVALID");

		const bad = await exchangeCode(token, "not-a-step-up-state", "bad-code");
		expect(bad.status).toBe(400);
		expect((await bad.json<{ code: string }>()).code).toBe("STEP_UP_STATE_INVALID");

		const started = await begin(token);
		expect(started.status).toBe(200);
		const startedBody = await started.json<{ state: string; authorize_url: string }>();
		expectAuthorizeUrl(startedBody.authorize_url);
		const db = await DB.getInstance();
		await db
			.updateTable("step_up_oauth_state")
			.set({ expires_at: new Date(Date.now() - 60_000) })
			.where("state", "=", startedBody.state)
			.execute();
		const expired = await exchangeCode(token, startedBody.state, "expired-code");
		expect(expired.status).toBe(400);
		expect((await expired.json<{ code: string }>()).code).toBe("STEP_UP_STATE_INVALID");
		expect(await elevationRows()).toHaveLength(0);
	});

	test("a different user, session, subject, scope, or client does not elevate", async () => {
		const token = await adminToken(false);
		const callsBefore = exchange?.mock.calls.length ?? 0;

		const started = await begin(token, "/org/agent-vault");
		const startedBody = await started.json<{ state: string }>();
		const otherBound = await signTestJwt(other.authServiceId, {
			scope: "openid email profile",
			cnf: { jkt: "other-device-jkt" },
		});
		const mismatch = await exchangeCode(otherBound, startedBody.state, "other-user-code");
		expect(mismatch.status).toBe(403);
		expect((await mismatch.json<{ code: string }>()).code).toBe("STEP_UP_USER_MISMATCH");
		expect(exchange?.mock.calls.length).toBe(callsBefore);
		const pending = await stateRow(startedBody.state);
		expect(pending?.consumed_at).toBeNull();
		const retried = await exchangeCode(token, startedBody.state, `ok:${startedBody.state}`, true);
		expect(retried.status).toBe(200);
		const db = await DB.getInstance();
		await db.deleteFrom("step_up_elevation").where("user_id", "=", seed.masterUser.id).execute();
		const callsAfterRetry = exchange?.mock.calls.length ?? 0;

		const sessionStart = await begin(token);
		const sessionBody = await sessionStart.json<{ state: string }>();
		await db
			.updateTable("step_up_oauth_state")
			.set({ session_key: "other-jkt" })
			.where("state", "=", sessionBody.state)
			.execute();
		const sessionMismatch = await exchangeCode(token, sessionBody.state, "session-code");
		expect(sessionMismatch.status).toBe(403);
		expect((await sessionMismatch.json<{ code: string }>()).code).toBe("STEP_UP_USER_MISMATCH");
		expect(exchange?.mock.calls.length).toBe(callsAfterRetry);
		expect((await stateRow(sessionBody.state))?.consumed_at).toBeNull();

		const subjectStart = await begin(token);
		const subjectBody = await subjectStart.json<{ state: string }>();
		const subject = await exchangeCode(token, subjectBody.state, "other:subject", true);
		expect(subject.status).toBe(403);
		expect((await subject.json<{ code: string }>()).code).toBe("STEP_UP_USER_MISMATCH");

		const scopeStart = await begin(token);
		const scopeBody = await scopeStart.json<{ state: string }>();
		const scope = await exchangeCode(token, scopeBody.state, "noscope:token", true);
		expect(scope.status).toBe(403);
		expect((await scope.json<{ code: string }>()).code).toBe("STEP_UP_SCOPE_MISSING");

		const clientStart = await begin(token);
		const clientBody = await clientStart.json<{ state: string }>();
		const client = await exchangeCode(token, clientBody.state, "client:other", true);
		expect(client.status).toBe(403);
		expect((await client.json<{ code: string }>()).code).toBe("STEP_UP_CLIENT_MISMATCH");

		expect(await elevationRows()).toHaveLength(0);
		const stillDenied = await createIdentity(token, "still-denied");
		expect(stillDenied.status).toBe(403);
		expect((await stillDenied.json<{ code: string }>()).code).toBe("STEP_UP_REQUIRED");
	});

	test("an unsafe return path is stored as Agent Access", async () => {
		const token = await adminToken(false);
		for (const returnPath of ["https://evil.example/phish", "//evil.example"]) {
			const started = await begin(token, returnPath);
			expect(started.status).toBe(200);
			const body = await started.json<{ state: string; return_path: string }>();
			expect(body.return_path).toBe("/org/agent-access");
			const row = await stateRow(body.state);
			expect(row?.return_path).toBe("/org/agent-access");
		}
	});

	test("a completed step-up lets the same user create a machine identity", async () => {
		const token = await adminToken(false);
		const started = await begin(token, "/org/agent-vault");
		expect(started.status).toBe(200);
		const startedBody = await started.json<{ authorize_url: string; state: string; return_path: string }>();
		expect(startedBody.return_path).toBe("/org/agent-vault");
		const state = expectAuthorizeUrl(startedBody.authorize_url);
		expect(state).toBe(startedBody.state);

		const done = await exchangeCode(token, state, `ok:${state}`, true);
		expect(done.status).toBe(200);
		const doneBody = await done.json<{ elevated_until: string; return_path: string }>();
		expect(doneBody.return_path).toBe("/org/agent-vault");
		expect(Date.parse(doneBody.elevated_until)).toBeGreaterThan(Date.now() + 4 * 60 * 1000);
		expect(exchange).toHaveBeenCalled();
		const lastCall = exchange?.mock.calls.at(-1);
		expect(lastCall?.[0]).toBe(`ok:${state}`);
		expect(lastCall?.[1]).toBe(config.ATRIUM_WEB_CALLBACK_URL);
		expect(lastCall?.[2]).toBe(config.ATRIUM_WEB_CLIENT_ID);
		expect(lastCall?.[3]).toBe(config.ATRIUM_WEB_CLIENT_SECRET);

		const created = await createIdentity(token, "browser-agent");
		expect(created.status).toBe(201);
		const createdBody = await created.json<{ token: string; client_id: string }>();
		expect(createdBody.token).toStartWith("miv1.");
		expect(createdBody.client_id).toBeTruthy();

		const replay = await exchangeCode(token, state, `ok:${state}`);
		expect(replay.status).toBe(400);
		expect((await replay.json<{ code: string }>()).code).toBe("STEP_UP_STATE_INVALID");
	});

	test("expired browser elevation fails closed and a jwt elevated_until still works", async () => {
		const db = await DB.getInstance();
		await db
			.updateTable("step_up_elevation")
			.set({ elevated_until: new Date(Date.now() - 60_000) })
			.where("user_id", "=", seed.masterUser.id)
			.execute();
		const denied = await createIdentity(await adminToken(false), "expired-elevation");
		expect(denied.status).toBe(403);
		expect((await denied.json<{ code: string }>()).code).toBe("STEP_UP_REQUIRED");

		const created = await createIdentity(await adminToken(true), "cli-agent");
		expect(created.status).toBe(201);
		expect((await created.json<{ token: string }>()).token).toStartWith("miv1.");
	});

	test("an unbound session cannot store, exchange, or inherit elevation", async () => {
		const unbound = boundCaller("");
		const statesBefore = await emptySessionStates();
		await expect(StepUpService.begin(unbound, "/org/agent-vault")).rejects.toMatchObject({
			statusCode: 403,
			code: "STEP_UP_REQUIRED",
		});
		await expect(StepUpService.begin(boundCaller(undefined), "/org/agent-vault")).rejects.toMatchObject({
			statusCode: 403,
			code: "STEP_UP_REQUIRED",
		});
		await expect(StepUpService.begin(boundCaller("   "), "/org/agent-vault")).rejects.toMatchObject({
			statusCode: 403,
			code: "STEP_UP_REQUIRED",
		});
		expect(await emptySessionStates()).toBe(statesBefore);

		const started = await StepUpService.begin(boundCaller(deviceJkt), "/org/agent-vault");
		const callsBefore = exchange?.mock.calls.length ?? 0;
		await expect(
			StepUpService.exchange(unbound, {
				code: `ok:${started.state}`,
				state: started.state,
				dpopProof: "not-a-proof",
			}),
		).rejects.toMatchObject({ statusCode: 403, code: "STEP_UP_REQUIRED" });
		await expect(
			StepUpService.exchange(boundCaller(undefined), {
				code: `ok:${started.state}`,
				state: started.state,
				dpopProof: "",
			}),
		).rejects.toMatchObject({ statusCode: 403, code: "STEP_UP_REQUIRED" });
		expect(exchange?.mock.calls.length).toBe(callsBefore);
		expect((await stateRow(started.state))?.consumed_at).toBeNull();

		const db = await DB.getInstance();
		const until = new Date(Date.now() + 5 * 60 * 1000);
		await db
			.insertInto("step_up_elevation")
			.values({
				id: randomUUID(),
				user_id: seed.masterUser.id,
				org_id: seed.org.id,
				directory_user_id: seed.masterUser.authServiceId,
				session_key: "",
				elevated_until: until,
				created_at: new Date(),
			})
			.execute();
		await db
			.insertInto("step_up_elevation")
			.values({
				id: randomUUID(),
				user_id: seed.masterUser.id,
				org_id: seed.org.id,
				directory_user_id: seed.masterUser.authServiceId,
				session_key: deviceJkt,
				elevated_until: until,
				created_at: new Date(),
			})
			.execute();

		const lookup = {
			userId: seed.masterUser.id,
			orgId: seed.org.id,
			directoryUserId: seed.masterUser.authServiceId,
		};
		await expect(StepUpService.liveElevation({ ...lookup, sessionKey: "" })).rejects.toMatchObject({
			statusCode: 403,
			code: "STEP_UP_REQUIRED",
		});
		await expect(
			StepUpService.liveElevation({ ...lookup, sessionKey: undefined }),
		).rejects.toMatchObject({ statusCode: 403, code: "STEP_UP_REQUIRED" });
		expect(await StepUpService.liveElevation({ ...lookup, sessionKey: "other-device-jkt" })).toBeNull();
		expect(await StepUpService.liveElevation({ ...lookup, sessionKey: deviceJkt })).toBeInstanceOf(Date);

		const denied = await createIdentity(await unboundToken(), "unbound-cannot-inherit");
		expect(denied.status).toBe(403);
		const deniedBody = await denied.json<{ code: string; error: string; authorize_url?: string }>();
		expect(deniedBody.code).toBe("STEP_UP_REQUIRED");
		expect(deniedBody.authorize_url).toBeUndefined();
		expect(deniedBody.error).toBe("A device-bound session is required for step-up.");
		const httpBegin = await begin(await unboundToken());
		expect(httpBegin.status).toBe(403);
		expect((await httpBegin.json<{ code: string }>()).code).toBe("STEP_UP_REQUIRED");
		expect(await emptySessionStates()).toBe(statesBefore);
	});
});

describe.serial("cli broker step-up completion", () => {
	let cliSeed: SeedOrgResult;
	let cliJkt = "";
	let cliProofKey: CryptoKey | undefined;
	let cliProofJwk: JWK | undefined;
	const deviceCode = "cli-device-code-secret";
	let startDevice: ReturnType<typeof spyOn<typeof identity, "startCliStepUpDeviceAuthorization">> | undefined;
	let cliExchange: ReturnType<typeof spyOn<typeof identity, "exchangeAuthorizationCode">> | undefined;

	function cliCaller(sessionKey = cliJkt, clientId: string | undefined = config.ATRIUM_CLI_CLIENT_ID): TokenVaultCaller {
		return {
			userId: cliSeed.masterUser.id,
			orgId: cliSeed.org.id,
			authType: "user",
			directoryUserId: cliSeed.masterUser.authServiceId,
			clientId,
			deviceJkt: sessionKey,
		};
	}

	async function cliState(state: string) {
		const db = await DB.getInstance();
		return db.selectFrom("step_up_oauth_state").selectAll().where("state", "=", state).executeTakeFirst();
	}

	async function cliProof() {
		if (!cliProofKey || !cliProofJwk) throw new Error("cli device key was not created");
		return new SignJWT({
			htm: "POST",
			htu: identity.publicTokenEndpoint(),
			jti: randomUUID(),
		})
			.setProtectedHeader({
				alg: "ES256",
				typ: "dpop+jwt",
				jwk: cliProofJwk as JWTHeaderParameters["jwk"],
			})
			.setIssuedAt()
			.sign(cliProofKey);
	}

	async function cliAccessToken(
		claims: Record<string, unknown> = {},
		options?: { exp?: number; iat?: number },
		sub = cliSeed.masterUser.authServiceId,
	) {
		return signTestJwt(
			sub,
			{
				scope: "openid email profile step_up",
				client_id: config.ATRIUM_CLI_CLIENT_ID,
				cnf: { jkt: cliJkt },
				...claims,
			},
			options,
		);
	}

	beforeAll(async () => {
		const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
		cliProofKey = privateKey;
		cliProofJwk = await exportJWK(publicKey);
		cliJkt = await calculateJwkThumbprint(cliProofJwk, "sha256");
		cliSeed = await seedOrg();
		setupUserOrgTuples(cliSeed.masterUser.id, cliSeed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		startDevice = spyOn(identity, "startCliStepUpDeviceAuthorization").mockImplementation(async () => ({
			device_code: deviceCode,
			user_code: "ABCD-EFGH",
			verification_uri: "http://localhost:8080/device",
			verification_uri_complete: "http://localhost:8080/device?user_code=ABCD-EFGH",
			expires_in: 600,
			interval: 5,
			client_id: config.ATRIUM_CLI_CLIENT_ID,
			token_endpoint: "https://auth.example/oauth/token",
		}));
		cliExchange = spyOn(identity, "exchangeAuthorizationCode").mockImplementation(async (code: string) => ({
			access_token: await signTestJwt(cliSeed.masterUser.authServiceId, {
				scope: code.startsWith("ok:") ? "openid email profile step_up" : "openid email profile",
				client_id: "envsync-web",
			}),
			expires_in: 900,
			token_type: "Bearer",
		}));
	}, 120000);

	afterAll(() => {
		startDevice?.mockRestore();
		cliExchange?.mockRestore();
	});

	test("stores the CLI device key and device-code hash, and a browser exchange cannot consume it", async () => {
		const started = await StepUpService.beginCli(cliCaller());
		expect(started.authorize_url).toBe("http://localhost:8080/device?user_code=ABCD-EFGH");
		expect(started.authorize_url).not.toContain(deviceCode);
		expect(started.device_code).toBe(deviceCode);
		expect(started.client_id).toBe(config.ATRIUM_CLI_CLIENT_ID);
		expect(started.token_url).toBe(identity.publicTokenEndpoint());
		expect(started.token_url).not.toContain("auth.example");
		expect(started.user_code).toBe("ABCD-EFGH");
		const row = await cliState(started.state);
		expect(row?.user_id).toBe(cliSeed.masterUser.id);
		expect(row?.org_id).toBe(cliSeed.org.id);
		expect(row?.directory_user_id).toBe(cliSeed.masterUser.authServiceId);
		expect(row?.session_key).toBe(cliJkt);
		expect(row?.device_code_hash).toBe(createHash("sha256").update(deviceCode).digest("hex"));
		expect(row?.return_path ?? "").not.toContain(deviceCode);
		expect(row?.consumed_at ?? null).toBeNull();

		const callsBefore = cliExchange?.mock.calls.length ?? 0;
		await expect(
			StepUpService.exchange(
				{ ...cliCaller("browser-jkt", config.ATRIUM_WEB_CLIENT_ID) },
				{ code: "ok:browser-on-cli", state: started.state, dpopProof: "unused" },
			),
		).rejects.toMatchObject({ statusCode: 403, code: "STEP_UP_USER_MISMATCH" });
		await expect(
			StepUpService.exchange(cliCaller(), {
				code: "ok:same-key-browser-exchange",
				state: started.state,
				dpopProof: await cliProof(),
			}),
		).rejects.toMatchObject({ statusCode: 400, code: "STEP_UP_STATE_INVALID" });
		expect(cliExchange?.mock.calls.length).toBe(callsBefore);
		expect((await cliState(started.state))?.consumed_at ?? null).toBeNull();
	});

	test("rejects a foreign device, client, scope, subject, or stale token without consuming the challenge", async () => {
		const started = await StepUpService.beginCli(cliCaller());
		const present = {
			state: started.state,
			deviceCode,
		};
		const rejected: Array<{ claims?: Record<string, unknown>; options?: { iat?: number }; sub?: string; code: string }> = [
			{ claims: { cnf: { jkt: "other-device-jkt" } }, code: "STEP_UP_USER_MISMATCH" },
			{ claims: { client_id: config.ATRIUM_WEB_CLIENT_ID }, code: "STEP_UP_CLIENT_MISMATCH" },
			{ claims: { scope: "openid email profile" }, code: "STEP_UP_SCOPE_MISSING" },
			{ sub: "atrium-other-user", code: "STEP_UP_USER_MISMATCH" },
			{ options: { iat: Math.floor(Date.now() / 1000) - 1000 }, code: "STEP_UP_EXCHANGE_FAILED" },
		];
		for (const attempt of rejected) {
			const accessToken = await cliAccessToken(attempt.claims, attempt.options, attempt.sub);
			await expect(
				StepUpService.completeCli(cliCaller(), { ...present, accessToken }),
			).rejects.toMatchObject({ code: attempt.code });
			expect((await cliState(started.state))?.consumed_at ?? null).toBeNull();
		}

		await expect(
			StepUpService.completeCli(cliCaller(), { ...present, deviceCode: "wrong-device-code", accessToken: await cliAccessToken() }),
		).rejects.toMatchObject({ statusCode: 400, code: "STEP_UP_STATE_INVALID" });
		expect((await cliState(started.state))?.consumed_at ?? null).toBeNull();

		await expect(
			StepUpService.completeCli(cliCaller("other-cli-jkt"), { ...present, accessToken: await cliAccessToken() }),
		).rejects.toMatchObject({ statusCode: 403, code: "STEP_UP_USER_MISMATCH" });
		await expect(
			StepUpService.completeCli(cliCaller(cliJkt, config.ATRIUM_WEB_CLIENT_ID), {
				...present,
				accessToken: await cliAccessToken(),
			}),
		).rejects.toMatchObject({ statusCode: 403, code: "STEP_UP_CLIENT_MISMATCH" });
		expect((await cliState(started.state))?.consumed_at ?? null).toBeNull();
	});

	test("records elevation only for the initiating CLI key and refuses a replay", async () => {
		const started = await StepUpService.beginCli(cliCaller());
		const done = await StepUpService.completeCli(cliCaller(), {
			state: started.state,
			deviceCode,
			accessToken: await cliAccessToken(),
		});
		expect(Date.parse(done.elevated_until)).toBeGreaterThan(Date.now());
		const lookup = {
			userId: cliSeed.masterUser.id,
			orgId: cliSeed.org.id,
			directoryUserId: cliSeed.masterUser.authServiceId,
		};
		expect(await StepUpService.liveElevation({ ...lookup, sessionKey: cliJkt })).toBeInstanceOf(Date);
		expect(await StepUpService.liveElevation({ ...lookup, sessionKey: "browser-jkt" })).toBeNull();
		expect(await StepUpService.liveElevation({ ...lookup, sessionKey: "other-cli-jkt" })).toBeNull();

		await expect(
			StepUpService.completeCli(cliCaller(), {
				state: started.state,
				deviceCode,
				accessToken: await cliAccessToken(),
			}),
		).rejects.toMatchObject({ statusCode: 400, code: "STEP_UP_STATE_INVALID" });
		expect((await cliState(started.state))?.consumed_at).toBeInstanceOf(Date);
	});

	test("a browser challenge cannot be completed by the CLI, and the browser can still exchange it", async () => {
		const browserCaller = cliCaller(cliJkt, "");
		const started = await StepUpService.begin(browserCaller, "/org/agent-vault");
		expect((await cliState(started.state))?.device_code_hash ?? null).toBeNull();
		expect((await cliState(started.state))?.session_key).toBe(cliJkt);
		await expect(
			StepUpService.completeCli(cliCaller(), {
				state: started.state,
				deviceCode,
				accessToken: await cliAccessToken(),
			}),
		).rejects.toMatchObject({ statusCode: 400, code: "STEP_UP_STATE_INVALID" });
		expect((await cliState(started.state))?.consumed_at ?? null).toBeNull();

		const otherBrowser = await StepUpService.begin(cliCaller("browser-jkt", ""), "/org/agent-vault");
		await expect(
			StepUpService.completeCli(cliCaller(), {
				state: otherBrowser.state,
				deviceCode,
				accessToken: await cliAccessToken(),
			}),
		).rejects.toMatchObject({ statusCode: 403, code: "STEP_UP_USER_MISMATCH" });
		expect((await cliState(otherBrowser.state))?.consumed_at ?? null).toBeNull();

		const callsBefore = cliExchange?.mock.calls.length ?? 0;
		const exchanged = await StepUpService.exchange(browserCaller, {
			code: "ok:browser-still-valid",
			state: started.state,
			dpopProof: await cliProof(),
		});
		expect(Date.parse(exchanged.elevated_until)).toBeGreaterThan(Date.now());
		expect(cliExchange?.mock.calls.length).toBe(callsBefore + 1);
		expect((await cliState(started.state))?.consumed_at).toBeInstanceOf(Date);
		expect((await cliState(otherBrowser.state))?.consumed_at ?? null).toBeNull();
	});
});
