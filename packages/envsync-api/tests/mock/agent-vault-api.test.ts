import { generateKeyPairSync, randomUUID, sign } from "node:crypto";

import {
	calculateJwkThumbprint,
	exportJWK,
	generateKeyPair,
	SignJWT,
	type JWK,
	type JWTHeaderParameters,
} from "jose";

import { beforeAll, describe, expect, mock, spyOn, test } from "bun:test";

import { DB } from "@/libs/db";
import { AccessTreeService } from "@/services/access-tree.service";
import {
	deviceProofPayload,
	type DeviceProof,
} from "@/services/machine-identity.service";
import { signTestJwt, verifySignedTestJwt } from "../helpers/signed-jwt";
import { seedApp, seedEnvType, seedOrg, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest as rawTestRequest, type TestRequestOptions } from "../helpers/request";
import { config } from "@/utils/env";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: verifySignedTestJwt,
}));

const SECRET = "example-live-secret-4f2a";
const BILLING_SECRET = "example-billing-secret-91c0";
const PREFIX_SECRET = "example-prefix-secret-33ab";
const HOST_WIDE_SECRET = "example-hostwide-secret-77de";
const OTHER_SECRET = "example-other-tree-secret-18b6";
const LOOSE_SECRET = "example-loose-tree-secret-52c8";
const HOST = "api.example.dev";

let seed: SeedOrgResult;
let appId = "";
let envTypeId = "";

function deviceKeyPair() {
	const { publicKey, privateKey } = generateKeyPairSync("ed25519");
	return {
		spki: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
		signPayload: (payload: string) =>
			sign(null, Buffer.from(payload, "utf8"), privateKey).toString("base64"),
	};
}

type DeviceKeyPair = ReturnType<typeof deviceKeyPair>;

/**
 * A proof binds the request as the server sees it: the URL path plus search
 * and the raw body bytes. `target` must be exactly the path (with search)
 * that testRequest is called with.
 */
function proofFor(
	device: DeviceKeyPair,
	options: { method?: string; target?: string; body?: string; timestamp?: number | string } = {},
): DeviceProof {
	const method = options.method ?? "POST";
	const target = options.target ?? "/api/token_vault/access/Research/inject";
	const body = options.body ?? "";
	const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
	const url = new URL(target, "http://localhost");
	const path = `${url.pathname}${url.search}`;
	return {
		method,
		path,
		body,
		deviceTimestamp: timestamp,
		deviceProof: device.signPayload(deviceProofPayload(timestamp, method, path, body)),
	};
}

// Step-up is stored per device-bound session (DEV-213), so admin calls run as a
// browser session: web client_id, cnf.jkt, and a DPoP proof on every request.
const adminTokens = new Set<string>();
let adminDevice: { privateKey: CryptoKey; jwk: JWK; jkt: string };

async function adminToken(elevated: boolean) {
	const exp = Math.floor(Date.now() / 1000) + 15 * 60;
	const token = await signTestJwt(seed.masterUser.authServiceId, {
		scope: "token_vault",
		client_id: config.ATRIUM_WEB_CLIENT_ID,
		cnf: { jkt: adminDevice.jkt },
		...(elevated ? { elevated_until: exp } : {}),
	});
	adminTokens.add(token);
	return token;
}

async function adminProof(method: string, path: string, token: string) {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
	return new SignJWT({
		htm: method,
		htu: "http://localhost" + path.split("?")[0],
		jti: randomUUID(),
		ath: Buffer.from(digest).toString("base64url"),
	})
		.setProtectedHeader({ alg: "ES256", typ: "dpop+jwt", jwk: adminDevice.jwk as JWTHeaderParameters["jwk"] })
		.setIssuedAt()
		.sign(adminDevice.privateKey);
}

async function testRequest(path: string, options: TestRequestOptions = {}) {
	const token = options.token;
	if (!token || !adminTokens.has(token)) return rawTestRequest(path, options);
	const { token: _token, ...rest } = options;
	return rawTestRequest(path, {
		...rest,
		headers: {
			...options.headers,
			Authorization: "DPoP " + token,
			DPoP: await adminProof(options.method ?? "GET", path, token),
		},
	});
}

async function registerAdminDevice() {
	const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
	const jwk = await exportJWK(publicKey);
	adminDevice = { privateKey, jwk, jkt: await calculateJwkThumbprint(jwk, "sha256") };
	const db = await DB.getInstance();
	await db
		.insertInto("session_devices")
		.values({
			id: randomUUID(),
			directory_user_id: seed.masterUser.authServiceId,
			user_id: seed.masterUser.id,
			client_id: config.ATRIUM_WEB_CLIENT_ID,
			jkt: adminDevice.jkt,
			label: "Browser",
			created_at: new Date(),
			last_used_at: new Date(),
			revoked_at: null,
			approval_status: "active",
		})
		.execute();
}

function machineHeaders(
	device: DeviceKeyPair,
	token: string,
	options: { method?: string; target?: string; body?: unknown } = {},
) {
	// `body` is the same object testRequest serializes, so the signed bytes and
	// the sent bytes are identical JSON.stringify output.
	const proof = proofFor(device, {
		method: options.method,
		target: options.target,
		body: options.body === undefined ? "" : JSON.stringify(options.body),
	});
	return {
		Authorization: `Bearer ${token}`,
		"x-device-proof": proof.deviceProof,
		"x-device-timestamp": String(proof.deviceTimestamp),
	};
}

async function createIdentity(device: DeviceKeyPair, name = "ci-deploy") {
	const res = await testRequest("/api/machine_vault/identities", {
		method: "POST",
		token: await adminToken(true),
		body: { name, kind: "ci", device_key: device.spki, lifetime_seconds: 900 },
	});
	expect(res.status).toBe(201);
	const body = await res.json<{
		identity: { id: string; client_id: string };
		token: string;
		client_id: string;
	}>();
	expect(body.token).toStartWith("miv1.");
	return body;
}

describe.serial("agent vault: machine identities over the direct inject API", () => {
	let identityId = "";
	let clientId = "";
	let token = "";
	const device = deviceKeyPair();
	const wrongDevice = deviceKeyPair();

	beforeAll(async () => {
		process.env.TOKEN_VAULT = "on";
		seed = await seedOrg();
		await registerAdminDevice();
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const enable = await testRequest("/api/token_vault/settings", {
			method: "PUT",
			token: seed.masterUser.token,
			body: { enabled: true },
		});
		expect(enable.status).toBe(200);

		const app = await seedApp(seed.org.id, { name: "Research App" });
		const env = await seedEnvType(seed.org.id, app.id, { name: "dev" });
		appId = app.id;
		envTypeId = env.id;

		const tree = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: await adminToken(false),
			body: { name: "Research", step_up_required: false, app_id: appId, env_type_id: envTypeId },
		});
		expect(tree.status).toBe(201);

		const integration = await testRequest("/api/token_vault/access/Research/integrations", {
			method: "POST",
			token: await adminToken(false),
			body: {
				name: "Example",
				kind: "api_key",
				host: HOST,
				header_name: "Authorization",
				header_prefix: "Bearer ",
				env_name: "EXAMPLE_API_KEY",
				path_prefix: "/svc",
				secret: SECRET,
			},
		});
		expect(integration.status).toBe(201);

		for (const decoy of [
			{ name: "Billing", path_prefix: "/billing", env_name: "BILLING_API_KEY", secret: BILLING_SECRET },
			{ name: "Prefix", path_prefix: "/s", env_name: "PREFIX_KEY", secret: PREFIX_SECRET },
			{ name: "HostWide", path_prefix: undefined, env_name: "HOST_WIDE_KEY", secret: HOST_WIDE_SECRET },
		]) {
			const created = await testRequest("/api/token_vault/access/Research/integrations", {
				method: "POST",
				token: await adminToken(false),
				body: {
					name: decoy.name,
					kind: "api_key",
					host: HOST,
					header_name: "Authorization",
					header_prefix: "Bearer ",
					env_name: decoy.env_name,
					...(decoy.path_prefix ? { path_prefix: decoy.path_prefix } : {}),
					secret: decoy.secret,
				},
			});
			expect(created.status).toBe(201);
		}
	}, 120000);

	test("creating an identity requires step-up and returns the token once", async () => {
		const denied = await testRequest("/api/machine_vault/identities", {
			method: "POST",
			token: await adminToken(false),
			body: { name: "no-step-up", kind: "ci", device_key: device.spki },
		});
		expect(denied.status).toBe(403);
		const deniedBody = await denied.json<{ code: string; authorize_url: string }>();
		expect(deniedBody.code).toBe("STEP_UP_REQUIRED");
		const authorizeUrl = new URL(deniedBody.authorize_url);
		expect(authorizeUrl.pathname).toBe("/oauth/authorize");
		expect(authorizeUrl.searchParams.get("client_id")).toBe("envsync-web");
		expect(authorizeUrl.searchParams.get("response_type")).toBe("code");
		expect(authorizeUrl.searchParams.get("redirect_uri")).toBe("http://app.lvh.me:8001/auth/callback");
		expect(authorizeUrl.searchParams.get("state")).toMatch(/^su_[A-Za-z0-9_-]{32,}$/);
		expect(authorizeUrl.searchParams.get("prompt")).toBe("login");
		expect((authorizeUrl.searchParams.get("scope") ?? "").split(/\s+/)).toContain("step_up");

		const created = await createIdentity(device);
		identityId = created.identity.id;
		clientId = created.client_id;
		token = created.token;

		const fetched = await testRequest(`/api/machine_vault/identities/${identityId}`, {
			token: await adminToken(false),
		});
		expect(fetched.status).toBe(200);
		const serialized = JSON.stringify(await fetched.json());
		expect(serialized.includes(created.token)).toBe(false);
		expect(serialized.includes("token_hash")).toBe(false);
		expect(serialized.includes("\"device_key\":")).toBe(false);
		expect(serialized.includes("device_key_hash")).toBe(false);
	});

	test("inject without policy is denied; the policy editor needs step-up", async () => {
		const injectBody = { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId };
		const res = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(device, token, { body: injectBody }),
			body: injectBody,
		});
		expect(res.status).toBe(403);
		const body = await res.json<{ code: string; reason: string }>();
		expect(body.code).toBe("MACHINE_POLICY_DENIED");
		expect(body.reason).toBe("no_policies");

		const noStepUp = await testRequest(`/api/machine_vault/identities/${identityId}/policies`, {
			method: "PUT",
			token: await adminToken(false),
			body: { project_id: appId, env_id: "*", path_prefix: "/svc", action: "inject" },
		});
		expect(noStepUp.status).toBe(403);
		expect((await noStepUp.json<{ code: string }>()).code).toBe("STEP_UP_REQUIRED");
	});

	test("an inject-only policy allows inject but not read for the same item", async () => {
		const policy = await testRequest(`/api/machine_vault/identities/${identityId}/policies`, {
			method: "PUT",
			token: await adminToken(true),
			body: { project_id: appId, env_id: "*", path_prefix: "/svc", action: "inject" },
		});
		expect(policy.status).toBe(201);

		const injectRequest = { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId };
		const inject = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(device, token, { body: injectRequest }),
			body: injectRequest,
		});
		expect(inject.status).toBe(200);
		const injectBody = await inject.json<{ matched: boolean; headers: Record<string, string> }>();
		expect(injectBody.matched).toBe(true);
		expect(injectBody.headers.Authorization).toBe(`Bearer ${SECRET}`);
		// The inject body carries only material to apply — never policy or vault internals.
		const injectSerialized = JSON.stringify(injectBody);
		expect(injectSerialized.includes("vault_key")).toBe(false);
		expect(injectSerialized.includes(BILLING_SECRET)).toBe(false);
		expect(injectSerialized.includes(PREFIX_SECRET)).toBe(false);
		expect(injectSerialized.includes(HOST_WIDE_SECRET)).toBe(false);

		const readTarget = `/api/token_vault/access/Research/env?project_id=${appId}&env_id=${envTypeId}&path=/svc/token`;
		const read = await testRequest(readTarget, {
			headers: machineHeaders(device, token, { method: "GET", target: readTarget }),
		});
		expect(read.status).toBe(403);
		expect((await read.json<{ code: string }>()).code).toBe("MACHINE_POLICY_DENIED");

		const deniedBody = { host: HOST, path: "/other/path", project_id: appId, env_id: envTypeId };
		const deniedHost = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(device, token, { body: deniedBody }),
			body: deniedBody,
		});
		expect(deniedHost.status).toBe(403);
	});

	test("a read policy allows the env read; an unmatched host injects nothing", async () => {
		const policy = await testRequest(`/api/machine_vault/identities/${identityId}/policies`, {
			method: "PUT",
			token: await adminToken(true),
			body: { project_id: appId, env_id: "*", path_prefix: "/svc", action: "read" },
		});
		expect(policy.status).toBe(201);

		const readTarget = `/api/token_vault/access/Research/env?project_id=${appId}&env_id=${envTypeId}&path=/svc/token`;
		const read = await testRequest(readTarget, {
			headers: machineHeaders(device, token, { method: "GET", target: readTarget }),
		});
		expect(read.status).toBe(200);
		const readBody = await read.json<{ env: Record<string, string> }>();
		expect(readBody.env.EXAMPLE_API_KEY).toBe(SECRET);
		expect(readBody.env.BILLING_API_KEY).toBeUndefined();
		expect(readBody.env.PREFIX_KEY).toBeUndefined();
		expect(readBody.env.HOST_WIDE_KEY).toBeUndefined();
		const readSerialized = JSON.stringify(readBody);
		expect(readSerialized.includes(BILLING_SECRET)).toBe(false);
		expect(readSerialized.includes(PREFIX_SECRET)).toBe(false);
		expect(readSerialized.includes(HOST_WIDE_SECRET)).toBe(false);

		const unmatchedRequest = { host: "unknown.example.dev", path: "/svc/token", project_id: appId, env_id: envTypeId };
		const unmatched = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(device, token, { body: unmatchedRequest }),
			body: unmatchedRequest,
		});
		expect(unmatched.status).toBe(200);
		const unmatchedBody = await unmatched.json<{ matched: boolean }>();
		expect(unmatchedBody.matched).toBe(false);
	});

	test("a token presented with a different device key is rejected", async () => {
		const injectBody = { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId };
		const res = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(wrongDevice, token, { body: injectBody }),
			body: injectBody,
		});
		expect(res.status).toBe(403);
		expect((await res.json<{ code: string }>()).code).toBe("DEVICE_KEY_MISMATCH");
	});

	test("a policy for one project does not inject another tree", async () => {
		const otherApp = await seedApp(seed.org.id, { name: "Other App" });
		const otherEnv = await seedEnvType(seed.org.id, otherApp.id, { name: "dev" });
		const otherTree = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: await adminToken(false),
			body: { name: "Other", step_up_required: false, app_id: otherApp.id, env_type_id: otherEnv.id },
		});
		expect(otherTree.status).toBe(201);
		const otherIntegration = await testRequest("/api/token_vault/access/Other/integrations", {
			method: "POST",
			token: await adminToken(false),
			body: {
				name: "Other",
				kind: "api_key",
				host: HOST,
				header_name: "Authorization",
				header_prefix: "Bearer ",
				env_name: "OTHER_API_KEY",
				path_prefix: "/svc",
				secret: OTHER_SECRET,
			},
		});
		expect(otherIntegration.status).toBe(201);

		const injectBody = { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId };
		const res = await testRequest("/api/token_vault/access/Other/inject", {
			method: "POST",
			headers: machineHeaders(device, token, { target: "/api/token_vault/access/Other/inject", body: injectBody }),
			body: injectBody,
		});
		const raw = await res.text();
		expect(res.status).toBe(403);
		const payload = JSON.parse(raw) as { code?: string; reason?: string };
		expect(payload.code).toBe("MACHINE_POLICY_DENIED");
		expect(payload.reason).toBe("project_mismatch");
		expect(raw.includes(OTHER_SECRET)).toBe(false);
	});

	test("revocation needs step-up and the token dies immediately", async () => {
		const noStepUp = await testRequest(`/api/machine_vault/identities/${identityId}/revoke`, {
			method: "POST",
			token: await adminToken(false),
		});
		expect(noStepUp.status).toBe(403);
		expect((await noStepUp.json<{ code: string }>()).code).toBe("STEP_UP_REQUIRED");

		const revoke = await testRequest(`/api/machine_vault/identities/${identityId}/revoke`, {
			method: "POST",
			token: await adminToken(true),
		});
		expect(revoke.status).toBe(200);

		const injectBody = { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId };
		const res = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(device, token, { body: injectBody }),
			body: injectBody,
		});
		expect(res.status).toBe(401);
		expect((await res.json<{ code: string }>()).code).toBe("MACHINE_IDENTITY_REVOKED");
	});

	test("the audit log has one row per action, reasons on denials, and no secrets", async () => {
		const res = await testRequest(
			`/api/machine_vault/audit?identity_id=${identityId}`,
			{ token: await adminToken(false) },
		);
		expect(res.status).toBe(200);
		const body = await res.json<{
			entries: { action: string; decision: string; reason: string; client_id: string }[];
		}>();

		const count = (action: string, decision?: string) =>
			body.entries.filter(
				entry => entry.action === action && (!decision || entry.decision === decision),
			).length;
		expect(count("machine_identity_created")).toBe(1);
		expect(count("machine_identity_revoked")).toBe(1);
		expect(count("machine_identity_policy_changed")).toBe(2);
		expect(count("machine_identity_inject", "deny")).toBe(5);
		expect(count("machine_identity_inject", "allow")).toBe(2);
		expect(count("machine_identity_read", "deny")).toBe(1);
		expect(count("machine_identity_read", "allow")).toBe(1);
		for (const entry of body.entries) {
			if (entry.decision === "deny") expect(entry.reason.length).toBeGreaterThan(0);
			expect(entry.client_id).toBe(clientId);
		}

		// Value scan: no audit row may contain a secret value.
		const serialized = JSON.stringify(body.entries);
		expect(serialized.includes(SECRET)).toBe(false);
		expect(serialized.includes(BILLING_SECRET)).toBe(false);
		expect(serialized.includes(PREFIX_SECRET)).toBe(false);
		expect(serialized.includes(HOST_WIDE_SECRET)).toBe(false);
		expect(serialized.includes(OTHER_SECRET)).toBe(false);
		expect(serialized.includes(token)).toBe(false);
	});

	test("an unlabeled tree fails closed and a dot-segment cannot reach another prefix", async () => {
		const looseTree = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: await adminToken(false),
			body: { name: "Loose", step_up_required: false },
		});
		expect(looseTree.status).toBe(201);
		const looseIntegration = await testRequest("/api/token_vault/access/Loose/integrations", {
			method: "POST",
			token: await adminToken(false),
			body: {
				name: "Loose",
				kind: "api_key",
				host: HOST,
				header_name: "Authorization",
				header_prefix: "Bearer ",
				env_name: "LOOSE_API_KEY",
				path_prefix: "/svc",
				secret: LOOSE_SECRET,
			},
		});
		expect(looseIntegration.status).toBe(201);

		const fresh = deviceKeyPair();
		const created = await createIdentity(fresh, "loose-agent");
		const looseRequest = { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId };
		const loose = await testRequest("/api/token_vault/access/Loose/inject", {
			method: "POST",
			headers: machineHeaders(fresh, created.token, { target: "/api/token_vault/access/Loose/inject", body: looseRequest }),
			body: looseRequest,
		});
		const looseRaw = await loose.text();
		expect(loose.status).toBe(403);
		const looseBody = JSON.parse(looseRaw) as { code?: string; reason?: string };
		expect(looseBody.code).toBe("MACHINE_POLICY_DENIED");
		expect(looseBody.reason).toBe("tree_unscoped");
		expect(looseRaw.includes(LOOSE_SECRET)).toBe(false);

		const policy = await testRequest(`/api/machine_vault/identities/${created.identity.id}/policies`, {
			method: "PUT",
			token: await adminToken(true),
			body: { project_id: appId, env_id: "*", path_prefix: "/svc", action: "inject" },
		});
		expect(policy.status).toBe(201);
		const escapedRequest = { host: HOST, path: "/svc/../billing", project_id: appId, env_id: envTypeId };
		const escaped = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(fresh, created.token, { target: "/api/token_vault/access/Research/inject", body: escapedRequest }),
			body: escapedRequest,
		});
		const escapedRaw = await escaped.text();
		expect(escaped.status).toBe(403);
		const escapedBody = JSON.parse(escapedRaw) as { code?: string; reason?: string };
		expect(escapedBody.code).toBe("MACHINE_POLICY_DENIED");
		expect(escapedBody.reason).toBe("path_mismatch");
		expect(escapedRaw.includes(BILLING_SECRET)).toBe(false);
		expect(escapedRaw.includes(SECRET)).toBe(false);
	});

	test("device proof covers the env query", async () => {
		const fresh = deviceKeyPair();
		const created = await createIdentity(fresh, "env-query-agent");
		const policy = await testRequest(`/api/machine_vault/identities/${created.identity.id}/policies`, {
			method: "PUT",
			token: await adminToken(true),
			body: { project_id: appId, env_id: "*", path_prefix: "/svc", action: "read" },
		});
		expect(policy.status).toBe(201);

		const target = `/api/token_vault/access/Research/env?project_id=${appId}&env_id=${envTypeId}&path=/svc/token`;
		const ok = await testRequest(target, {
			headers: machineHeaders(fresh, created.token, { method: "GET", target }),
		});
		expect(ok.status).toBe(200);

		// The env query is part of the signed path: a proof signed for a
		// different env does not bind this request.
		const otherEnv = `/api/token_vault/access/Research/env?project_id=${appId}&env_id=other-env&path=/svc/token`;
		const wrongEnv = await testRequest(target, {
			headers: machineHeaders(fresh, created.token, { method: "GET", target: otherEnv }),
		});
		expect(wrongEnv.status).toBe(403);
		expect((await wrongEnv.json<{ code: string }>()).code).toBe("DEVICE_KEY_MISMATCH");
	});

	test("audit from and to reject invalid dates", async () => {
		const badFrom = await testRequest(`/api/machine_vault/audit?identity_id=${identityId}&from=not-a-date`, {
			token: await adminToken(false),
		});
		expect(badFrom.status).toBe(400);
		const badTo = await testRequest(`/api/machine_vault/audit?identity_id=${identityId}&to=also-not-a-date`, {
			token: await adminToken(false),
		});
		expect(badTo.status).toBe(400);

		// A valid range filters created_at; the action filter stays bound.
		const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
		const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
		const ranged = await testRequest(
			`/api/machine_vault/audit?identity_id=${identityId}&from=${encodeURIComponent(since)}&to=${encodeURIComponent(future)}&action=machine_identity_created`,
			{ token: await adminToken(false) },
		);
		expect(ranged.status).toBe(200);
		const rangedBody = await ranged.json<{ entries: { action: string }[] }>();
		expect(rangedBody.entries.length).toBeGreaterThan(0);
		for (const entry of rangedBody.entries) expect(entry.action).toBe("machine_identity_created");

		const empty = await testRequest(
			`/api/machine_vault/audit?identity_id=${identityId}&from=${encodeURIComponent(future)}`,
			{ token: await adminToken(false) },
		);
		expect(empty.status).toBe(200);
		expect((await empty.json<{ entries: unknown[] }>()).entries.length).toBe(0);
	});

	test("rotate of a revoked identity is refused", async () => {
		const fresh = deviceKeyPair();
		const created = await createIdentity(fresh, "revoked-rotate");
		const db = await DB.getInstance();
		const before = await db
			.selectFrom("machine_identity")
			.selectAll()
			.where("id", "=", created.identity.id)
			.executeTakeFirstOrThrow();

		const revoke = await testRequest(`/api/machine_vault/identities/${created.identity.id}/revoke`, {
			method: "POST",
			token: await adminToken(true),
		});
		expect(revoke.status).toBe(200);

		const res = await testRequest(`/api/machine_vault/identities/${created.identity.id}/rotate`, {
			method: "POST",
			token: await adminToken(true),
		});
		expect(res.status).toBe(409);
		expect((await res.json<{ code: string }>()).code).toBe("MACHINE_IDENTITY_REVOKED");

		const after = await db
			.selectFrom("machine_identity")
			.selectAll()
			.where("id", "=", created.identity.id)
			.executeTakeFirstOrThrow();
		expect(after.token_hash).toBe(before.token_hash);
	});

	test("allow is written only after a successful secret read", async () => {
		const fresh = deviceKeyPair();
		const created = await createIdentity(fresh, "audit-order-agent");
		for (const action of ["inject", "read"] as const) {
			const policy = await testRequest(`/api/machine_vault/identities/${created.identity.id}/policies`, {
				method: "PUT",
				token: await adminToken(true),
				body: { project_id: appId, env_id: "*", path_prefix: "/svc", action },
			});
			expect(policy.status).toBe(201);
		}

		const db = await DB.getInstance();
		const callRows = async () =>
			(await db
				.selectFrom("machine_identity_audit")
				.selectAll()
				.where("identity_id", "=", created.identity.id)
				.execute()).filter(
				row => row.action === "machine_identity_inject" || row.action === "machine_identity_read",
			);
		const allows = async (action: "machine_identity_inject" | "machine_identity_read") =>
			(await callRows()).filter(row => row.decision === "allow" && row.action === action);

		const injectTarget = "/api/token_vault/access/Research/inject";
		const injectRequest = { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId };

		// A vault or KMS throw leaves no allow row: one deny row, never an allow.
		const brokenRead = spyOn(AccessTreeService, "inject").mockImplementation(async () => {
			throw new Error("vault unavailable");
		});
		try {
			const failed = await testRequest(injectTarget, {
				method: "POST",
				headers: machineHeaders(fresh, created.token, { target: injectTarget, body: injectRequest }),
				body: injectRequest,
			});
			expect(failed.status).toBe(500);
		} finally {
			brokenRead.mockRestore();
		}
		expect((await allows("machine_identity_inject")).length).toBe(0);
		const afterFailure = await callRows();
		expect(afterFailure.length).toBe(1);
		expect(afterFailure[0]?.decision).toBe("deny");

		// The allow row appears only after the secret read has returned.
		const realInject = AccessTreeService.inject;
		let allowsDuringInject = -1;
		const injectOrder = spyOn(AccessTreeService, "inject").mockImplementation(async (...args) => {
			allowsDuringInject = (await allows("machine_identity_inject")).length;
			return realInject.apply(AccessTreeService, args);
		});
		try {
			const inject = await testRequest(injectTarget, {
				method: "POST",
				headers: machineHeaders(fresh, created.token, { target: injectTarget, body: injectRequest }),
				body: injectRequest,
			});
			expect(inject.status).toBe(200);
		} finally {
			injectOrder.mockRestore();
		}
		expect(allowsDuringInject).toBe(0);
		expect((await allows("machine_identity_inject")).length).toBe(1);

		// The same holds for the env read.
		const realEnv = AccessTreeService.env;
		let allowsDuringEnv = -1;
		const envOrder = spyOn(AccessTreeService, "env").mockImplementation(async (...args) => {
			allowsDuringEnv = (await allows("machine_identity_read")).length;
			return realEnv.apply(AccessTreeService, args);
		});
		try {
			const envTarget = `/api/token_vault/access/Research/env?project_id=${appId}&env_id=${envTypeId}&path=/svc/token`;
			const env = await testRequest(envTarget, {
				headers: machineHeaders(fresh, created.token, { method: "GET", target: envTarget }),
			});
			expect(env.status).toBe(200);
		} finally {
			envOrder.mockRestore();
		}
		expect(allowsDuringEnv).toBe(0);
		expect((await allows("machine_identity_read")).length).toBe(1);

		// The rows hold no secret bytes.
		const serialized = JSON.stringify(await callRows());
		expect(serialized.includes(SECRET)).toBe(false);
		expect(serialized.includes(created.token)).toBe(false);
	});
});
