import { generateKeyPairSync, sign } from "node:crypto";

import { beforeAll, describe, expect, mock, test } from "bun:test";

import {
	deviceProofPayload,
	type DeviceProof,
} from "@/services/machine-identity.service";
import { signTestJwt, verifySignedTestJwt } from "../helpers/signed-jwt";
import { seedOrg, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: verifySignedTestJwt,
}));

const SECRET = "example-live-secret-4f2a";
const HOST = "api.example.dev";

let seed: SeedOrgResult;

function deviceKeyPair() {
	const { publicKey, privateKey } = generateKeyPairSync("ed25519");
	return {
		spki: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
		signPayload: (payload: string) =>
			sign(null, Buffer.from(payload, "utf8"), privateKey).toString("base64"),
	};
}

type DeviceKeyPair = ReturnType<typeof deviceKeyPair>;

function proofFor(
	device: DeviceKeyPair,
	options: { method?: string; path?: string; timestamp?: number | string } = {},
): DeviceProof {
	const method = options.method ?? "POST";
	const path = options.path ?? "/api/token_vault/access/Research/inject";
	const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
	return {
		method,
		path,
		deviceTimestamp: timestamp,
		deviceProof: device.signPayload(deviceProofPayload(timestamp, method, path)),
	};
}

async function adminToken(elevated: boolean) {
	const exp = Math.floor(Date.now() / 1000) + 15 * 60;
	return signTestJwt(seed.masterUser.authServiceId, {
		scope: "token_vault",
		...(elevated ? { elevated_until: exp } : {}),
	});
}

function machineHeaders(device: DeviceKeyPair, token: string, options: Parameters<typeof proofFor>[1] = {}) {
	const proof = proofFor(device, options);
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

		const tree = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: await adminToken(false),
			body: { name: "Research", step_up_required: false },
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
				secret: SECRET,
			},
		});
		expect(integration.status).toBe(201);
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
		expect(deniedBody.authorize_url).toContain("/oauth/authorize");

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
		const res = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(device, token),
			body: { host: HOST, path: "/svc/token", project_id: "proj-1", env_id: "dev" },
		});
		expect(res.status).toBe(403);
		const body = await res.json<{ code: string; reason: string }>();
		expect(body.code).toBe("MACHINE_POLICY_DENIED");
		expect(body.reason).toBe("no_policies");

		const noStepUp = await testRequest(`/api/machine_vault/identities/${identityId}/policies`, {
			method: "PUT",
			token: await adminToken(false),
			body: { project_id: "proj-1", env_id: "*", path_prefix: "/svc", action: "inject" },
		});
		expect(noStepUp.status).toBe(403);
		expect((await noStepUp.json<{ code: string }>()).code).toBe("STEP_UP_REQUIRED");
	});

	test("an inject-only policy allows inject but not read for the same item", async () => {
		const policy = await testRequest(`/api/machine_vault/identities/${identityId}/policies`, {
			method: "PUT",
			token: await adminToken(true),
			body: { project_id: "proj-1", env_id: "*", path_prefix: "/svc", action: "inject" },
		});
		expect(policy.status).toBe(201);

		const inject = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(device, token),
			body: { host: HOST, path: "/svc/token", project_id: "proj-1", env_id: "dev" },
		});
		expect(inject.status).toBe(200);
		const injectBody = await inject.json<{ matched: boolean; headers: Record<string, string> }>();
		expect(injectBody.matched).toBe(true);
		expect(injectBody.headers.Authorization).toBe(`Bearer ${SECRET}`);
		// The inject body carries only material to apply — never policy or vault internals.
		expect(JSON.stringify(injectBody).includes("vault_key")).toBe(false);

		const read = await testRequest(
			"/api/token_vault/access/Research/env?project_id=proj-1&env_id=dev&path=/svc/token",
			{ headers: machineHeaders(device, token, { method: "GET", path: "/api/token_vault/access/Research/env" }) },
		);
		expect(read.status).toBe(403);
		expect((await read.json<{ code: string }>()).code).toBe("MACHINE_POLICY_DENIED");

		const deniedHost = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(device, token),
			body: { host: HOST, path: "/other/path", project_id: "proj-1", env_id: "dev" },
		});
		expect(deniedHost.status).toBe(403);
	});

	test("a read policy allows the env read; an unmatched host injects nothing", async () => {
		const policy = await testRequest(`/api/machine_vault/identities/${identityId}/policies`, {
			method: "PUT",
			token: await adminToken(true),
			body: { project_id: "proj-1", env_id: "*", path_prefix: "/svc", action: "read" },
		});
		expect(policy.status).toBe(201);

		const read = await testRequest(
			"/api/token_vault/access/Research/env?project_id=proj-1&env_id=dev&path=/svc/token",
			{ headers: machineHeaders(device, token, { method: "GET", path: "/api/token_vault/access/Research/env" }) },
		);
		expect(read.status).toBe(200);
		const readBody = await read.json<{ env: Record<string, string> }>();
		expect(readBody.env.EXAMPLE_API_KEY).toBe(SECRET);

		const unmatched = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(device, token),
			body: { host: "unknown.example.dev", path: "/svc/token", project_id: "proj-1", env_id: "dev" },
		});
		expect(unmatched.status).toBe(200);
		const unmatchedBody = await unmatched.json<{ matched: boolean }>();
		expect(unmatchedBody.matched).toBe(false);
	});

	test("a token presented with a different device key is rejected", async () => {
		const res = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(wrongDevice, token),
			body: { host: HOST, path: "/svc/token", project_id: "proj-1", env_id: "dev" },
		});
		expect(res.status).toBe(403);
		expect((await res.json<{ code: string }>()).code).toBe("DEVICE_KEY_MISMATCH");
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

		const res = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(device, token),
			body: { host: HOST, path: "/svc/token", project_id: "proj-1", env_id: "dev" },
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
		expect(count("machine_identity_inject", "deny")).toBe(2);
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
		expect(serialized.includes(token)).toBe(false);
	});
});
