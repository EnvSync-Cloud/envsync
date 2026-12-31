import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import {
	calculateJwkThumbprint,
	decodeJwt,
	exportJWK,
	generateKeyPair,
	SignJWT,
	type JWK,
	type JWTHeaderParameters,
} from "jose";

import { setAtriumPasswordCodeSupportForTests } from "@/helpers/atrium-features";
import * as identity from "@/helpers/identity";
import { DB } from "@/libs/db";
import { AuditLogService } from "@/services/audit_log.service";
import { OrgService } from "@/services/org.service";
import { UserService } from "@/services/user.service";
import { config } from "@/utils/env";
import { resetFGA, setupUserOrgTuples } from "../helpers/fga";
import { cleanupDB, seedOrg, type SeedOrgResult } from "../helpers/db";
import { testRequest } from "../helpers/request";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: async (token: string) => {
		if (token.startsWith("test-token-")) {
			const sub = token.slice("test-token-".length);
			return { sub, iss: "http://localhost:8080", aud: "test" };
		}
		return decodeJwt(token);
	},
}));

const resourceUrl = "http://localhost/api/auth/me";

async function deviceKey() {
	const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
	const jwk = await exportJWK(publicKey);
	const jkt = await calculateJwkThumbprint(jwk, "sha256");
	return { privateKey, jwk, jkt };
}

async function proof(input: {
	key: CryptoKey;
	jwk: JWK;
	method: string;
	url: string;
	accessToken?: string;
	extra?: Record<string, unknown>;
}) {
	const claims: Record<string, unknown> = {
		htm: input.method,
		htu: input.url,
		jti: crypto.randomUUID(),
		...input.extra,
	};
	if (input.accessToken) {
		const digest = await crypto.subtle.digest(
			"SHA-256",
			new TextEncoder().encode(input.accessToken),
		);
		claims.ath = Buffer.from(digest).toString("base64url");
	}
	return new SignJWT(claims)
		.setProtectedHeader({
			alg: "ES256",
			typ: "dpop+jwt",
			jwk: input.jwk as JWTHeaderParameters["jwk"],
		})
		.setIssuedAt()
		.sign(input.key);
}

async function accessToken(input: { key: CryptoKey; jkt: string; sub: string; clientId: string }) {
	return new SignJWT({
		client_id: input.clientId,
		cnf: { jkt: input.jkt },
	})
		.setProtectedHeader({ alg: "ES256" })
		.setIssuer(identity.getIdentityIssuer())
		.setSubject(input.sub)
		.setIssuedAt()
		.setExpirationTime("15m")
		.sign(input.key);
}

async function insertDevice(input: {
	directoryUserId: string;
	userId?: string | null;
	jkt: string;
	clientId: string;
	revoked?: boolean;
	approvalStatus?: "active" | "pending";
	label?: string;
}) {
	const db = await DB.getInstance();
	await db
		.insertInto("session_devices")
		.values({
			id: randomUUID(),
			directory_user_id: input.directoryUserId,
			user_id: input.userId ?? null,
			client_id: input.clientId,
			jkt: input.jkt,
			label: input.label ?? "Browser",
			created_at: new Date(),
			last_used_at: new Date(),
			revoked_at: input.revoked ? new Date() : null,
			...(input.approvalStatus ? { approval_status: input.approvalStatus } : {}),
		})
		.execute();
}

async function deviceRows(jkt?: string) {
	const db = await DB.getInstance();
	let query = db
		.selectFrom("session_devices")
		.select(["id", "jkt", "revoked_at", "directory_user_id", "client_id", "approval_status"]);
	if (jkt) query = query.where("jkt", "=", jkt);
	return query.execute();
}

async function seedSessionOrg() {
	const seed = await seedOrg();
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
		have_api_access: true,
		have_billing_options: true,
		have_webhook_access: true,
	});
	return seed;
}

async function sessionMaterial(seed: SeedOrgResult, clientId: string) {
	const device = await deviceKey();
	const token = await accessToken({
		key: device.privateKey,
		jkt: device.jkt,
		sub: seed.masterUser.authServiceId,
		clientId,
	});
	return { ...device, token };
}

async function requestSession(token: string, device: Awaited<ReturnType<typeof deviceKey>>) {
	const signed = await proof({
		key: device.privateKey,
		jwk: device.jwk,
		method: "GET",
		url: resourceUrl,
		accessToken: token,
	});
	const res = await testRequest("/api/auth/me", {
		headers: {
			Authorization: `DPoP ${token}`,
			DPoP: signed,
		},
	});
	const body = (await res.json()) as { code?: string; error?: string };
	return { res, body };
}

const enforceBefore = config.ENFORCE_BETA_DEVICE;
const spies: Array<{ mockRestore: () => void }> = [];

function track<T extends { mockRestore: () => void }>(spy: T) {
	spies.push(spy);
	return spy;
}

function expectStatus(status: number, actual: number, body: unknown) {
	if (actual !== status) {
		throw new Error(`expected ${status}, got ${actual}: ${JSON.stringify(body)}`);
	}
}

beforeEach(async () => {
	await cleanupDB();
	resetFGA();
});

afterEach(() => {
	config.ENFORCE_BETA_DEVICE = enforceBefore;
	setAtriumPasswordCodeSupportForTests(null);
	for (const spy of spies) spy.mockRestore();
	spies.length = 0;
});

describe("SessionDeviceService.assertActive", () => {
	test("no-row rejected", async () => {
		const { SessionDeviceService } = await import("@/services/session-device.service");
		try {
			await SessionDeviceService.assertActive("directory-user", "missing-jkt");
			throw new Error("expected DPOP_UNKNOWN_DEVICE");
		} catch (error) {
			expect(error).toMatchObject({ code: "DPOP_UNKNOWN_DEVICE", statusCode: 401 });
		}
	});

	test("active-row allowed", async () => {
		const { SessionDeviceService } = await import("@/services/session-device.service");
		const jkt = "active-jkt";
		await insertDevice({
			directoryUserId: "directory-user",
			jkt,
			clientId: config.ATRIUM_WEB_CLIENT_ID,
		});
		await SessionDeviceService.assertActive("directory-user", jkt);
	});

	test("revoked-row DPOP_REVOKED", async () => {
		const { SessionDeviceService } = await import("@/services/session-device.service");
		const jkt = "revoked-jkt";
		await insertDevice({
			directoryUserId: "directory-user",
			jkt,
			clientId: config.ATRIUM_WEB_CLIENT_ID,
			revoked: true,
		});
		try {
			await SessionDeviceService.assertActive("directory-user", jkt);
			throw new Error("expected DPOP_REVOKED");
		} catch (error) {
			expect(error).toMatchObject({ code: "DPOP_REVOKED", statusCode: 401 });
		}
	});

	test("touch inserts a missing device row", async () => {
		const { SessionDeviceService } = await import("@/services/session-device.service");
		await SessionDeviceService.touch({
			directoryUserId: "directory-user",
			userId: null,
			clientId: config.ATRIUM_WEB_CLIENT_ID,
			jkt: "issued-jkt",
			label: "Browser",
		});
		const rows = await deviceRows("issued-jkt");
		expect(rows).toHaveLength(1);
		expect(rows[0]?.revoked_at).toBeNull();
	});

	test("touch does not insert a missing device row for an ordinary request", async () => {
		const { SessionDeviceService } = await import("@/services/session-device.service");
		await SessionDeviceService.touch(
			{
				directoryUserId: "directory-user",
				userId: null,
				clientId: config.ATRIUM_WEB_CLIENT_ID,
				jkt: "ordinary-jkt",
				label: "Browser",
			},
			{ createIfMissing: false },
		);
		expect(await deviceRows("ordinary-jkt")).toHaveLength(0);
	});
});

describe("session device requests", () => {
	test("no-row rejected", async () => {
		const seed = await seedSessionOrg();
		const session = await sessionMaterial(seed, config.ATRIUM_WEB_CLIENT_ID);
		const { res, body } = await requestSession(session.token, session);
		expectStatus(401, res.status, body);
		expect(body.code).toBe("DPOP_UNKNOWN_DEVICE");
		expect(await deviceRows(session.jkt)).toHaveLength(0);
	});

	test("active-row allowed", async () => {
		const seed = await seedSessionOrg();
		const session = await sessionMaterial(seed, config.ATRIUM_WEB_CLIENT_ID);
		await insertDevice({
			directoryUserId: seed.masterUser.authServiceId,
			userId: seed.masterUser.id,
			jkt: session.jkt,
			clientId: config.ATRIUM_WEB_CLIENT_ID,
		});
		const { res, body } = await requestSession(session.token, session);
		expectStatus(200, res.status, body);
	});

	test("revoked-row DPOP_REVOKED", async () => {
		const seed = await seedSessionOrg();
		const session = await sessionMaterial(seed, config.ATRIUM_WEB_CLIENT_ID);
		await insertDevice({
			directoryUserId: seed.masterUser.authServiceId,
			userId: seed.masterUser.id,
			jkt: session.jkt,
			clientId: config.ATRIUM_WEB_CLIENT_ID,
			revoked: true,
		});
		const { res, body } = await requestSession(session.token, session);
		expectStatus(401, res.status, body);
		expect(body.code).toBe("DPOP_REVOKED");
		const rows = await deviceRows(session.jkt);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.revoked_at).not.toBeNull();
	});

	test("a web cookie without a DPoP proof is rejected", async () => {
		const seed = await seedSessionOrg();
		const session = await sessionMaterial(seed, config.ATRIUM_WEB_CLIENT_ID);
		const res = await testRequest("/api/auth/me", {
			headers: { Cookie: `access_token=${session.token}` },
		});
		const body = (await res.json()) as { code?: string };
		expectStatus(401, res.status, body);
		expect(body.code).toBe("DPOP_REQUIRED");
	});

	test("login inserts the row before the next request", async () => {
		const seed = await seedSessionOrg();
		const session = await sessionMaterial(seed, config.ATRIUM_WEB_CLIENT_ID);
		const state = crypto.randomUUID();
		const exchangeProof = await proof({
			key: session.privateKey,
			jwk: session.jwk,
			method: "POST",
			url: identity.publicTokenEndpoint(),
		});
		const exchange = track(spyOn(identity, "exchangeAuthorizationCode")).mockResolvedValue({
			access_token: session.token,
			refresh_token: "refresh-token",
			expires_in: 900,
			refresh_expires_in: 86_400,
			token_type: "DPoP",
		});

		const login = await testRequest("/api/access/web/exchange", {
			method: "POST",
			headers: {
				Cookie: `envsync_login_state=${state}`,
				DPoP: exchangeProof,
			},
			body: { code: "login-code", state, device_label: "Browser" },
		});
		const loginBody = (await login.json()) as { code?: string; access_token?: string };
		expectStatus(200, login.status, loginBody);
		expect(exchange).toHaveBeenCalled();

		const rows = await deviceRows(session.jkt);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.directory_user_id).toBe(seed.masterUser.authServiceId);
		expect(rows[0]?.revoked_at).toBeNull();

		const { res, body } = await requestSession(session.token, session);
		expectStatus(200, res.status, body);
	});

	test("refresh inserts the row before the next request", async () => {
		const seed = await seedSessionOrg();
		const session = await sessionMaterial(seed, config.ATRIUM_WEB_CLIENT_ID);
		const refreshProof = await proof({
			key: session.privateKey,
			jwk: session.jwk,
			method: "POST",
			url: identity.publicTokenEndpoint(),
		});
		track(spyOn(identity, "refreshDirectoryToken")).mockResolvedValue({
			access_token: session.token,
			refresh_token: "refresh-token",
			expires_in: 900,
			refresh_expires_in: 86_400,
			token_type: "DPoP",
		});

		const refresh = await testRequest("/api/access/web/refresh", {
			method: "POST",
			headers: {
				Cookie: "refresh_token=refresh-token",
				DPoP: refreshProof,
			},
			body: { device_label: "Browser" },
		});
		const refreshBody = (await refresh.json()) as { code?: string; access_token?: string };
		expectStatus(200, refresh.status, refreshBody);

		const rows = await deviceRows(session.jkt);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.revoked_at).toBeNull();

		const { res, body } = await requestSession(session.token, session);
		expectStatus(200, res.status, body);
	});

	test("DPoP-Bind is ignored when Atrium does not advertise password-code", async () => {
		setAtriumPasswordCodeSupportForTests(false);
		const seed = await seedSessionOrg();
		const session = await sessionMaterial(seed, config.ATRIUM_WEB_CLIENT_ID);
		const refreshProof = await proof({
			key: session.privateKey,
			jwk: session.jwk,
			method: "POST",
			url: identity.publicTokenEndpoint(),
		});
		const refresh = track(spyOn(identity, "refreshDirectoryToken")).mockResolvedValue({
			access_token: session.token,
			refresh_token: "refresh-token",
			expires_in: 900,
			refresh_expires_in: 86_400,
			token_type: "DPoP",
		});
		const response = await testRequest("/api/access/web/refresh", {
			method: "POST",
			headers: {
				Cookie: "refresh_token=refresh-token",
				DPoP: refreshProof,
				"DPoP-Bind": "not-forwarded",
			},
			body: { device_label: "Browser" },
		});
		const body = (await response.json()) as { code?: string };
		expectStatus(200, response.status, body);
		expect(refresh.mock.calls[0]?.[4]).toBeUndefined();
		expect(await deviceRows(session.jkt)).toHaveLength(1);
	});

	test("DPoP-Bind rotation stores the new key when Atrium returns it", async () => {
		setAtriumPasswordCodeSupportForTests(true);
		const seed = await seedSessionOrg();
		const session = await sessionMaterial(seed, config.ATRIUM_WEB_CLIENT_ID);
		const next = await deviceKey();
		const refreshProof = await proof({
			key: session.privateKey,
			jwk: session.jwk,
			method: "POST",
			url: identity.publicTokenEndpoint(),
			extra: { dpop_jkt: next.jkt },
		});
		const bindProof = await proof({
			key: next.privateKey,
			jwk: next.jwk,
			method: "POST",
			url: identity.publicTokenEndpoint(),
			extra: { prev_jkt: session.jkt },
		});
		const rotated = await accessToken({
			key: next.privateKey,
			jkt: next.jkt,
			sub: seed.masterUser.authServiceId,
			clientId: config.ATRIUM_WEB_CLIENT_ID,
		});
		const refresh = track(spyOn(identity, "refreshDirectoryToken")).mockResolvedValue({
			access_token: rotated,
			refresh_token: "refresh-token",
			expires_in: 900,
			refresh_expires_in: 86_400,
			token_type: "DPoP",
		});
		const response = await testRequest("/api/access/web/refresh", {
			method: "POST",
			headers: {
				Cookie: "refresh_token=refresh-token",
				DPoP: refreshProof,
				"DPoP-Bind": bindProof,
			},
			body: { device_label: "Browser" },
		});
		const body = (await response.json()) as { code?: string };
		expectStatus(200, response.status, body);
		expect(refresh.mock.calls[0]?.[3]).toBe(refreshProof);
		expect(refresh.mock.calls[0]?.[4]).toBe(bindProof);
		expect(await deviceRows(next.jkt)).toHaveLength(1);
	});

	test("cli session registration inserts the row before the next request", async () => {
		const seed = await seedSessionOrg();
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		const registerUrl = "http://localhost/api/access/cli/session";
		const registerProof = await proof({
			key: session.privateKey,
			jwk: session.jwk,
			method: "POST",
			url: registerUrl,
			accessToken: session.token,
		});

		const registered = await testRequest("/api/access/cli/session", {
			method: "POST",
			headers: {
				Authorization: `DPoP ${session.token}`,
				DPoP: registerProof,
			},
		});
		const registeredBody = (await registered.json()) as {
			code?: string;
			registered?: boolean;
			pending?: boolean;
		};
		expectStatus(200, registered.status, registeredBody);
		expect(registeredBody).toEqual({ registered: true });

		const rows = await deviceRows(session.jkt);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.directory_user_id).toBe(seed.masterUser.authServiceId);
		expect(rows[0]?.revoked_at).toBeNull();
		expect(rows[0]?.approval_status).toBe("active");

		const { res, body } = await requestSession(session.token, session);
		expectStatus(200, res.status, body);
	});
});

async function setOrgMetadata(orgId: string, metadata: Record<string, unknown>) {
	await OrgService.updateOrg(orgId, { metadata });
}

function enableDeviceFlag() {
	config.ENFORCE_BETA_DEVICE = true;
}

async function registerCli(session: Awaited<ReturnType<typeof sessionMaterial>>) {
	const registerUrl = "http://localhost/api/access/cli/session";
	const registerProof = await proof({
		key: session.privateKey,
		jwk: session.jwk,
		method: "POST",
		url: registerUrl,
		accessToken: session.token,
	});
	const registered = await testRequest("/api/access/cli/session", {
		method: "POST",
		headers: {
			Authorization: `DPoP ${session.token}`,
			DPoP: registerProof,
		},
	});
	const body = (await registered.json()) as {
		code?: string;
		registered?: boolean;
		pending?: boolean;
		error?: string;
	};
	return { registered, body };
}

async function browserExchange(session: Awaited<ReturnType<typeof sessionMaterial>>) {
	const state = crypto.randomUUID();
	const exchangeProof = await proof({
		key: session.privateKey,
		jwk: session.jwk,
		method: "POST",
		url: identity.publicTokenEndpoint(),
	});
	track(spyOn(identity, "exchangeAuthorizationCode")).mockResolvedValue({
		access_token: session.token,
		refresh_token: "refresh-token",
		expires_in: 900,
		refresh_expires_in: 86_400,
		token_type: "DPoP",
	});
	const login = await testRequest("/api/access/web/exchange", {
		method: "POST",
		headers: {
			Cookie: `envsync_login_state=${state}`,
			DPoP: exchangeProof,
		},
		body: { code: "login-code", state, device_label: "Browser" },
	});
	const loginBody = (await login.json()) as { code?: string };
	expectStatus(200, login.status, loginBody);
}

async function browserRefresh(session: Awaited<ReturnType<typeof sessionMaterial>>) {
	const refreshProof = await proof({
		key: session.privateKey,
		jwk: session.jwk,
		method: "POST",
		url: identity.publicTokenEndpoint(),
	});
	track(spyOn(identity, "refreshDirectoryToken")).mockResolvedValue({
		access_token: session.token,
		refresh_token: "refresh-token",
		expires_in: 900,
		refresh_expires_in: 86_400,
		token_type: "DPoP",
	});
	const refresh = await testRequest("/api/access/web/refresh", {
		method: "POST",
		headers: {
			Cookie: "refresh_token=refresh-token",
			DPoP: refreshProof,
		},
		body: { device_label: "Browser" },
	});
	const refreshBody = (await refresh.json()) as { code?: string };
	expectStatus(200, refresh.status, refreshBody);
}

describe("device approval flag", () => {
	test("org setting requires approval even when ENFORCE_BETA_DEVICE is false", async () => {
		config.ENFORCE_BETA_DEVICE = false;
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, {
			cli_devices_require_approval: true,
		});
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		const { registered, body } = await registerCli(session);
		expectStatus(200, registered.status, body);
		expect(body).toEqual({ registered: true, pending: true });
		expect((await deviceRows(session.jkt))[0]?.approval_status).toBe("pending");
		const next = await requestSession(session.token, session);
		expectStatus(401, next.res.status, next.body);
		expect(next.body.code).toBe("DPOP_DEVICE_PENDING");
	});

	test("org setting off stays on the current path even when ENFORCE_BETA_DEVICE is true", async () => {
		enableDeviceFlag();
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, {
			enforce_beta_device: true,
			cli_devices_require_approval: false,
		});
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		const { registered, body } = await registerCli(session);
		expectStatus(200, registered.status, body);
		expect(body).toEqual({ registered: true });
		expect((await deviceRows(session.jkt))[0]?.approval_status).toBe("active");
		const next = await requestSession(session.token, session);
		expectStatus(200, next.res.status, next.body);
	});

	test("env true and org flag true without the CLI policy registers an active device", async () => {
		enableDeviceFlag();
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, { enforce_beta_device: true });
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		const { registered, body } = await registerCli(session);
		expectStatus(200, registered.status, body);
		expect(body).toEqual({ registered: true });
		expect((await deviceRows(session.jkt))[0]?.approval_status).toBe("active");
		const next = await requestSession(session.token, session);
		expectStatus(200, next.res.status, next.body);
	});

	test("an existing pending CLI is allowed when org setting is off", async () => {
		enableDeviceFlag();
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, { cli_devices_require_approval: false });
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		await insertDevice({
			directoryUserId: seed.masterUser.authServiceId,
			userId: seed.masterUser.id,
			jkt: session.jkt,
			clientId: config.ATRIUM_CLI_CLIENT_ID,
			approvalStatus: "pending",
			label: "CLI",
		});
		const next = await requestSession(session.token, session);
		expectStatus(200, next.res.status, next.body);
		expect((await deviceRows(session.jkt))[0]?.approval_status).toBe("pending");

		const registered = await registerCli(session);
		expectStatus(200, registered.registered.status, registered.body);
		expect(registered.body).toEqual({ registered: true });
		expect((await deviceRows(session.jkt))[0]?.approval_status).toBe("pending");
	});

	test("registration does not report pending when org setting is off", async () => {
		enableDeviceFlag();
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, {
			cli_devices_require_approval: false,
		});
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		await insertDevice({
			directoryUserId: seed.masterUser.authServiceId,
			userId: seed.masterUser.id,
			jkt: session.jkt,
			clientId: config.ATRIUM_CLI_CLIENT_ID,
			approvalStatus: "pending",
			label: "CLI",
		});
		const registered = await registerCli(session);
		expectStatus(200, registered.registered.status, registered.body);
		expect(registered.body).toEqual({ registered: true });
		expect((await deviceRows(session.jkt))[0]?.approval_status).toBe("pending");
	});

	test("an identity with no membership still registers an active device", async () => {
		enableDeviceFlag();
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, {
			enforce_beta_device: true,
			cli_devices_require_approval: true,
		});
		const device = await deviceKey();
		const token = await accessToken({
			key: device.privateKey,
			jkt: device.jkt,
			sub: "idp-user-without-membership",
			clientId: config.ATRIUM_CLI_CLIENT_ID,
		});
		const registered = await registerCli({ ...device, token });
		expectStatus(200, registered.registered.status, registered.body);
		expect(registered.body).toEqual({ registered: true });
		expect((await deviceRows(device.jkt))[0]?.approval_status).toBe("active");
	});

	test("registration does not store a device when the organization cannot be read", async () => {
		enableDeviceFlag();
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, {
			enforce_beta_device: true,
			cli_devices_require_approval: true,
		});
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		track(spyOn(OrgService, "getOrg")).mockRejectedValue(new Error("org read failed"));
		const registered = await registerCli(session);
		expect(registered.registered.status).toBe(500);
		expect(registered.body).toEqual({ error: "Internal server error" });
		expect(await deviceRows(session.jkt)).toHaveLength(0);
	});

	test("registration does not store a device when the membership lookup fails", async () => {
		const seed = await seedSessionOrg();
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		track(spyOn(UserService, "resolveActiveMembershipByIdpId")).mockRejectedValue(new Error("membership read failed"));
		const registered = await registerCli(session);
		expect(registered.registered.status).toBe(500);
		expect(registered.body).toEqual({ error: "Internal server error" });
		expect(await deviceRows(session.jkt)).toHaveLength(0);
	});

	test("org setting on keeps a new CLI pending until approve even when ENFORCE_BETA_DEVICE is false", async () => {
		config.ENFORCE_BETA_DEVICE = false;
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, {
			cli_devices_require_approval: true,
		});
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		const { registered, body } = await registerCli(session);
		expectStatus(200, registered.status, body);
		expect(body).toEqual({ registered: true, pending: true });
		const row = (await deviceRows(session.jkt))[0];
		expect(row?.approval_status).toBe("pending");

		const rejected = await requestSession(session.token, session);
		expectStatus(401, rejected.res.status, rejected.body);
		expect(rejected.body.code).toBe("DPOP_DEVICE_PENDING");

		const again = await registerCli(session);
		expectStatus(200, again.registered.status, again.body);
		expect(again.body).toEqual({ registered: true, pending: true });
		expect((await deviceRows(session.jkt))[0]?.approval_status).toBe("pending");

		const audit = track(spyOn(AuditLogService, "notifyAuditSystem"));
		const approved = await testRequest(`/api/auth/sessions/${row?.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		const approvedBody = (await approved.json()) as { id?: string; approval_status?: string; code?: string };
		expectStatus(200, approved.status, approvedBody);
		expect(approvedBody).toEqual({ id: row?.id, approval_status: "active" });
		expect(audit).toHaveBeenCalledTimes(1);

		const repeated = await testRequest(`/api/auth/sessions/${row?.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		const repeatedBody = (await repeated.json()) as { approval_status?: string; code?: string };
		expectStatus(200, repeated.status, repeatedBody);
		expect(repeatedBody.approval_status).toBe("active");
		expect(audit).toHaveBeenCalledTimes(1);

		const allowed = await requestSession(session.token, session);
		expectStatus(200, allowed.res.status, allowed.body);
	});

	test("an already active CLI is not sent back to pending when the policy is on", async () => {
		enableDeviceFlag();
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, { enforce_beta_device: true });
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		const first = await registerCli(session);
		expect(first.body).toEqual({ registered: true });

		await setOrgMetadata(seed.org.id, {
			enforce_beta_device: true,
			cli_devices_require_approval: true,
		});
		const second = await registerCli(session);
		expectStatus(200, second.registered.status, second.body);
		expect(second.body).toEqual({ registered: true });
		expect((await deviceRows(session.jkt))[0]?.approval_status).toBe("active");
		const next = await requestSession(session.token, session);
		expectStatus(200, next.res.status, next.body);
	});

	test("web exchange and refresh still insert an active browser row when the policy is on", async () => {
		enableDeviceFlag();
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, {
			enforce_beta_device: true,
			cli_devices_require_approval: true,
		});
		const exchangeSession = await sessionMaterial(seed, config.ATRIUM_WEB_CLIENT_ID);
		await browserExchange(exchangeSession);
		expect((await deviceRows(exchangeSession.jkt))[0]?.approval_status).toBe("active");
		const exchangeNext = await requestSession(exchangeSession.token, exchangeSession);
		expectStatus(200, exchangeNext.res.status, exchangeNext.body);

		const refreshSession = await sessionMaterial(seed, config.ATRIUM_WEB_CLIENT_ID);
		await browserRefresh(refreshSession);
		expect((await deviceRows(refreshSession.jkt))[0]?.approval_status).toBe("active");
		const refreshNext = await requestSession(refreshSession.token, refreshSession);
		expectStatus(200, refreshNext.res.status, refreshNext.body);
	});

	test("a pending browser row stays on the current check while the flag is on", async () => {
		enableDeviceFlag();
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, {
			enforce_beta_device: true,
			cli_devices_require_approval: true,
		});
		const session = await sessionMaterial(seed, config.ATRIUM_WEB_CLIENT_ID);
		await insertDevice({
			directoryUserId: seed.masterUser.authServiceId,
			userId: seed.masterUser.id,
			jkt: session.jkt,
			clientId: config.ATRIUM_WEB_CLIENT_ID,
			approvalStatus: "pending",
		});
		const next = await requestSession(session.token, session);
		expectStatus(200, next.res.status, next.body);
	});

	test("a revoked CLI stays rejected with the flag off and on", async () => {
		const seed = await seedSessionOrg();
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		await insertDevice({
			directoryUserId: seed.masterUser.authServiceId,
			userId: seed.masterUser.id,
			jkt: session.jkt,
			clientId: config.ATRIUM_CLI_CLIENT_ID,
			revoked: true,
			approvalStatus: "active",
		});
		config.ENFORCE_BETA_DEVICE = false;
		const off = await requestSession(session.token, session);
		expectStatus(401, off.res.status, off.body);
		expect(off.body.code).toBe("DPOP_REVOKED");

		enableDeviceFlag();
		await setOrgMetadata(seed.org.id, {
			enforce_beta_device: true,
			cli_devices_require_approval: true,
		});
		const on = await requestSession(session.token, session);
		expectStatus(401, on.res.status, on.body);
		expect(on.body.code).toBe("DPOP_REVOKED");
	});

	test("turning the org setting off accepts a pending row and turning it on rejects that row again", async () => {
		config.ENFORCE_BETA_DEVICE = false;
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, {
			cli_devices_require_approval: true,
		});
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		const { registered, body } = await registerCli(session);
		expect(body).toEqual({ registered: true, pending: true });
		expectStatus(200, registered.status, body);

		const waiting = await requestSession(session.token, session);
		expect(waiting.body.code).toBe("DPOP_DEVICE_PENDING");

		await setOrgMetadata(seed.org.id, { cli_devices_require_approval: false });
		const rolledBack = await requestSession(session.token, session);
		expectStatus(200, rolledBack.res.status, rolledBack.body);
		expect((await deviceRows(session.jkt))[0]?.approval_status).toBe("pending");

		await setOrgMetadata(seed.org.id, { cli_devices_require_approval: true });
		const again = await requestSession(session.token, session);
		expectStatus(401, again.res.status, again.body);
		expect(again.body.code).toBe("DPOP_DEVICE_PENDING");
	});

	test("the sessions list keeps today's keys when org setting is off", async () => {
		enableDeviceFlag();
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, {
			cli_devices_require_approval: false,
		});
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		await insertDevice({
			directoryUserId: seed.masterUser.authServiceId,
			userId: seed.masterUser.id,
			jkt: session.jkt,
			clientId: config.ATRIUM_CLI_CLIENT_ID,
			approvalStatus: "pending",
			label: "CLI",
		});
		const listed = await testRequest("/api/auth/sessions", { token: seed.masterUser.token });
		const body = (await listed.json()) as {
			devices?: Array<Record<string, unknown>>;
			device_approval?: boolean;
			code?: string;
		};
		expectStatus(200, listed.status, body);
		expect(Object.keys(body).sort()).toEqual(["devices"]);
		expect(body.devices).toHaveLength(1);
		expect(Object.keys(body.devices?.[0] ?? {}).sort()).toEqual([
			"client_id",
			"created_at",
			"current",
			"id",
			"label",
			"last_used_at",
		]);
	});

	test("the sessions list includes approval status when org setting is on even if ENFORCE_BETA_DEVICE is false", async () => {
		config.ENFORCE_BETA_DEVICE = false;
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, {
			cli_devices_require_approval: true,
		});
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		await insertDevice({
			directoryUserId: seed.masterUser.authServiceId,
			userId: seed.masterUser.id,
			jkt: session.jkt,
			clientId: config.ATRIUM_CLI_CLIENT_ID,
			approvalStatus: "pending",
			label: "CLI",
		});
		const listed = await testRequest("/api/auth/sessions", { token: seed.masterUser.token });
		const body = (await listed.json()) as {
			devices?: Array<{ approval_status?: string; id?: string }>;
			device_approval?: boolean;
			code?: string;
		};
		expectStatus(200, listed.status, body);
		expect(body.device_approval).toBe(true);
		expect(body.devices?.[0]?.approval_status).toBe("pending");
	});

	test("approve returns 403 DEVICE_APPROVAL_DISABLED when org setting is off", async () => {
		enableDeviceFlag();
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, {
			enforce_beta_device: true,
			cli_devices_require_approval: false,
		});
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		await insertDevice({
			directoryUserId: seed.masterUser.authServiceId,
			userId: seed.masterUser.id,
			jkt: session.jkt,
			clientId: config.ATRIUM_CLI_CLIENT_ID,
			approvalStatus: "pending",
			label: "CLI",
		});
		const row = (await deviceRows(session.jkt))[0];
		const approved = await testRequest(`/api/auth/sessions/${row?.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		const body = (await approved.json()) as { code?: string; error?: string };
		expectStatus(403, approved.status, body);
		expect(body.code).toBe("DEVICE_APPROVAL_DISABLED");
		expect(body.error).toContain("disabled");
		expect((await deviceRows(session.jkt))[0]?.approval_status).toBe("pending");
	});

	test("approve does not revive a revoked device", async () => {
		enableDeviceFlag();
		const seed = await seedSessionOrg();
		await setOrgMetadata(seed.org.id, { cli_devices_require_approval: true });
		const session = await sessionMaterial(seed, config.ATRIUM_CLI_CLIENT_ID);
		await insertDevice({
			directoryUserId: seed.masterUser.authServiceId,
			userId: seed.masterUser.id,
			jkt: session.jkt,
			clientId: config.ATRIUM_CLI_CLIENT_ID,
			revoked: true,
			approvalStatus: "pending",
			label: "CLI",
		});
		const row = (await deviceRows(session.jkt))[0];
		const approved = await testRequest(`/api/auth/sessions/${row?.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		const body = (await approved.json()) as { code?: string };
		expectStatus(404, approved.status, body);
		expect((await deviceRows(session.jkt))[0]?.revoked_at).not.toBeNull();
	});
});
