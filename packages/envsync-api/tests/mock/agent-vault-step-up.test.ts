import { generateKeyPairSync, randomUUID } from "node:crypto";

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
		expect(row?.return_path).toBe("/org/agent-vault");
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

	test("an unsafe return path is stored as agent vault", async () => {
		const token = await adminToken(false);
		for (const returnPath of ["https://evil.example/phish", "//evil.example"]) {
			const started = await begin(token, returnPath);
			expect(started.status).toBe(200);
			const body = await started.json<{ state: string; return_path: string }>();
			expect(body.return_path).toBe("/org/agent-vault");
			const row = await stateRow(body.state);
			expect(row?.return_path).toBe("/org/agent-vault");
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
