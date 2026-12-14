import { generateKeyPairSync, sign } from "node:crypto";

import { beforeAll, describe, expect, mock, test } from "bun:test";

import {
	deviceProofPayload,
	type DeviceProof,
} from "@/services/machine-identity.service";
import { signTestJwt, verifySignedTestJwt } from "../helpers/signed-jwt";
import { seedApp, seedEnvType, seedOrg, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";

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
			body: { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId },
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

		const inject = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(device, token),
			body: { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId },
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

		const read = await testRequest(
			`/api/token_vault/access/Research/env?project_id=${appId}&env_id=${envTypeId}&path=/svc/token`,
			{ headers: machineHeaders(device, token, { method: "GET", path: "/api/token_vault/access/Research/env" }) },
		);
		expect(read.status).toBe(403);
		expect((await read.json<{ code: string }>()).code).toBe("MACHINE_POLICY_DENIED");

		const deniedHost = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(device, token),
			body: { host: HOST, path: "/other/path", project_id: appId, env_id: envTypeId },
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

		const read = await testRequest(
			`/api/token_vault/access/Research/env?project_id=${appId}&env_id=${envTypeId}&path=/svc/token`,
			{ headers: machineHeaders(device, token, { method: "GET", path: "/api/token_vault/access/Research/env" }) },
		);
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

		const unmatched = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(device, token),
			body: { host: "unknown.example.dev", path: "/svc/token", project_id: appId, env_id: envTypeId },
		});
		expect(unmatched.status).toBe(200);
		const unmatchedBody = await unmatched.json<{ matched: boolean }>();
		expect(unmatchedBody.matched).toBe(false);
	});

	test("a token presented with a different device key is rejected", async () => {
		const res = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(wrongDevice, token),
			body: { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId },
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

		const res = await testRequest("/api/token_vault/access/Other/inject", {
			method: "POST",
			headers: machineHeaders(device, token, { path: "/api/token_vault/access/Other/inject" }),
			body: { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId },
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

		const res = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(device, token),
			body: { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId },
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
		const loose = await testRequest("/api/token_vault/access/Loose/inject", {
			method: "POST",
			headers: machineHeaders(fresh, created.token, { path: "/api/token_vault/access/Loose/inject" }),
			body: { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId },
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
		const escaped = await testRequest("/api/token_vault/access/Research/inject", {
			method: "POST",
			headers: machineHeaders(fresh, created.token, { path: "/api/token_vault/access/Research/inject" }),
			body: { host: HOST, path: "/svc/../billing", project_id: appId, env_id: envTypeId },
		});
		const escapedRaw = await escaped.text();
		expect(escaped.status).toBe(403);
		const escapedBody = JSON.parse(escapedRaw) as { code?: string; reason?: string };
		expect(escapedBody.code).toBe("MACHINE_POLICY_DENIED");
		expect(escapedBody.reason).toBe("path_mismatch");
		expect(escapedRaw.includes(BILLING_SECRET)).toBe(false);
		expect(escapedRaw.includes(SECRET)).toBe(false);
	});
});
