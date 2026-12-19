import { generateKeyPairSync, randomUUID, sign } from "node:crypto";

import { beforeAll, describe, expect, mock, spyOn, test } from "bun:test";

import { DB } from "@/libs/db";
import { AccessTreeService } from "@/services/access-tree.service";
import { AuditLogService } from "@/services/audit_log.service";
import {
	deviceProofPayload,
	MachineIdentityService,
	sha256Hex,
	verifyMachineAuditChain,
	type DeviceProof,
	type MachineAuditHashFields,
} from "@/services/machine-identity.service";
import { MachinePolicyService } from "@/services/machine-policy.service";
import type { TokenVaultCaller } from "@/services/token-vault.service";
import { signTestJwt, verifySignedTestJwt } from "../helpers/signed-jwt";
import { seedApp, seedEnvType, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: verifySignedTestJwt,
}));

const SECRET = "suite-live-secret-4f2a";
const OTHER_SECRET = "suite-other-tree-secret-18b6";
const HOST = "api.example.dev";
const TREE = "IdentitySuite";
const OTHER_TREE = "IdentitySuiteOther";

let seed: SeedOrgResult;
let appId = "";
let envTypeId = "";
let otherAppId = "";
let otherEnvTypeId = "";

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
	const target = options.target ?? `/api/token_vault/access/${TREE}/inject`;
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

function userToken(
	user: { authServiceId: string },
	elevated: boolean,
) {
	const exp = Math.floor(Date.now() / 1000) + 15 * 60;
	return signTestJwt(user.authServiceId, {
		scope: "token_vault",
		...(elevated ? { elevated_until: exp } : {}),
	});
}

async function adminToken(elevated: boolean) {
	return userToken(seed.masterUser, elevated);
}

function machineHeaders(
	device: DeviceKeyPair,
	token: string,
	options: { method?: string; target?: string; body?: unknown; timestamp?: number | string } = {},
) {
	// `body` is the same object testRequest serializes, so the signed bytes and
	// the sent bytes are identical JSON.stringify output.
	const proof = proofFor(device, {
		method: options.method,
		target: options.target,
		body: options.body === undefined ? "" : JSON.stringify(options.body),
		timestamp: options.timestamp,
	});
	return {
		Authorization: `Bearer ${token}`,
		"x-device-proof": proof.deviceProof,
		"x-device-timestamp": String(proof.deviceTimestamp),
	};
}

async function createIdentity(
	device: DeviceKeyPair,
	name: string,
	admin: { authServiceId: string },
) {
	const res = await testRequest("/api/machine_vault/identities", {
		method: "POST",
		token: await userToken(admin, true),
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

describe.serial("agent vault: machine identity list, get, policy and audit suite", () => {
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

		const app = await seedApp(seed.org.id, { name: "Identity Suite App" });
		const env = await seedEnvType(seed.org.id, app.id, { name: "dev" });
		appId = app.id;
		envTypeId = env.id;

		const tree = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: await adminToken(false),
			body: { name: TREE, step_up_required: false, app_id: appId, env_type_id: envTypeId },
		});
		expect(tree.status).toBe(201);

		const integration = await testRequest(`/api/token_vault/access/${TREE}/integrations`, {
			method: "POST",
			token: await adminToken(false),
			body: {
				name: "Example",
				kind: "api_key",
				host: HOST,
				header_name: "Authorization",
				header_prefix: "Bearer ",
				env_name: "SUITE_API_KEY",
				path_prefix: "/svc",
				secret: SECRET,
			},
		});
		expect(integration.status).toBe(201);

		// A second tree bound to another application.
		const otherApp = await seedApp(seed.org.id, { name: "Identity Suite Other App" });
		const otherEnv = await seedEnvType(seed.org.id, otherApp.id, { name: "dev" });
		otherAppId = otherApp.id;
		otherEnvTypeId = otherEnv.id;
		const otherTree = await testRequest("/api/token_vault/access", {
			method: "POST",
			token: await adminToken(false),
			body: { name: OTHER_TREE, step_up_required: false, app_id: otherApp.id, env_type_id: otherEnv.id },
		});
		expect(otherTree.status).toBe(201);

		const otherIntegration = await testRequest(`/api/token_vault/access/${OTHER_TREE}/integrations`, {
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
	}, 120000);

	test("list and get omit the token", async () => {
		const device = deviceKeyPair();
		const created = await createIdentity(device, "suite-list", seed.masterUser);

		const list = await testRequest("/api/machine_vault/identities", { token: await adminToken(false) });
		expect(list.status).toBe(200);
		const listRaw = await list.text();
		const listBody = JSON.parse(listRaw) as { identities: { id: string; token?: string }[] };
		const listed = listBody.identities.find(row => row.id === created.identity.id);
		expect(listed).toBeDefined();
		expect(listed?.token).toBeUndefined();
		expect(listRaw.includes(created.token)).toBe(false);
		expect(listRaw.includes("token_hash")).toBe(false);
		expect(listRaw.includes("\"device_key\":")).toBe(false);
		expect(listRaw.includes("device_key_hash")).toBe(false);
		expect(listRaw.includes(SECRET)).toBe(false);

		const get = await testRequest(`/api/machine_vault/identities/${created.identity.id}`, {
			token: await adminToken(false),
		});
		expect(get.status).toBe(200);
		const getRaw = await get.text();
		const getBody = JSON.parse(getRaw) as { identity: { id: string; token?: string } };
		expect(getBody.identity.id).toBe(created.identity.id);
		expect(getBody.identity.token).toBeUndefined();
		expect(getRaw.includes(created.token)).toBe(false);
		expect(getRaw.includes("token_hash")).toBe(false);
		expect(getRaw.includes("\"device_key\":")).toBe(false);
		expect(getRaw.includes("device_key_hash")).toBe(false);

		// Another org's id is not readable here.
		const otherOrg = await seedOrg({ orgName: "Other Org" });
		setupUserOrgTuples(otherOrg.masterUser.id, otherOrg.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const foreign = await createIdentity(deviceKeyPair(), "foreign-identity", otherOrg.masterUser);
		const missing = await testRequest(`/api/machine_vault/identities/${foreign.identity.id}`, {
			token: await adminToken(false),
		});
		expect(missing.status).toBe(404);

		// List runs after the other org's identity exists, so a missing org filter fails.
		const isolated = await testRequest("/api/machine_vault/identities", { token: await adminToken(false) });
		expect(isolated.status).toBe(200);
		const isolatedRaw = await isolated.text();
		const isolatedBody = JSON.parse(isolatedRaw) as { identities: { id: string }[] };
		expect(isolatedBody.identities.some(row => row.id === created.identity.id)).toBe(true);
		expect(isolatedBody.identities.some(row => row.id === foreign.identity.id)).toBe(false);
		expect(isolatedRaw.includes(created.token)).toBe(false);
		expect(isolatedRaw.includes(foreign.token)).toBe(false);

		// A non-admin is 403 on both surfaces.
		const developer = await seedUser(seed.org.id, seed.roles.developer.id);
		setupUserOrgTuples(developer.id, seed.org.id, { can_view: true });
		const deniedList = await testRequest("/api/machine_vault/identities", {
			token: await userToken(developer, false),
		});
		expect(deniedList.status).toBe(403);
		expect((await deniedList.json<{ code: string }>()).code).toBe("ACCESS_MANAGER_ROLE_REQUIRED");
		const deniedGet = await testRequest(`/api/machine_vault/identities/${created.identity.id}`, {
			token: await userToken(developer, false),
		});
		expect(deniedGet.status).toBe(403);
		expect((await deniedGet.json<{ code: string }>()).code).toBe("ACCESS_MANAGER_ROLE_REQUIRED");
	});

	test("removed policy denies the next inject", async () => {
		const device = deviceKeyPair();
		const created = await createIdentity(device, "suite-policy", seed.masterUser);
		const identityId = created.identity.id;

		// A policy for one project does not inject another tree. Claim that
		// tree's own project and environment so the tree-scope check passes
		// and the deny comes from the policy.
		const policy = await testRequest(`/api/machine_vault/identities/${identityId}/policies`, {
			method: "PUT",
			token: await adminToken(true),
			body: { project_id: appId, env_id: "*", path_prefix: "/svc", action: "inject" },
		});
		expect(policy.status).toBe(201);
		const policyId = (await policy.json<{ policy: { id: string } }>()).policy.id;

		const crossBody = {
			host: HOST,
			path: "/svc/token",
			project_id: otherAppId,
			env_id: otherEnvTypeId,
		};
		const cross = await testRequest(`/api/token_vault/access/${OTHER_TREE}/inject`, {
			method: "POST",
			headers: machineHeaders(device, created.token, {
				target: `/api/token_vault/access/${OTHER_TREE}/inject`,
				body: crossBody,
			}),
			body: crossBody,
		});
		const crossRaw = await cross.text();
		expect(cross.status).toBe(403);
		const crossPayload = JSON.parse(crossRaw) as { code?: string; reason?: string };
		expect(crossPayload.code).toBe("MACHINE_POLICY_DENIED");
		expect(crossPayload.reason).toBe("no_matching_policy");
		expect(crossRaw.includes(OTHER_SECRET)).toBe(false);
		expect(crossRaw.includes(SECRET)).toBe(false);

		// With the policy in place the inject for that path succeeds.
		const injectTarget = `/api/token_vault/access/${TREE}/inject`;
		const injectBody = { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId };
		const allowed = await testRequest(injectTarget, {
			method: "POST",
			headers: machineHeaders(device, created.token, { target: injectTarget, body: injectBody }),
			body: injectBody,
		});
		expect(allowed.status).toBe(200);
		expect((await allowed.json<{ matched: boolean }>()).matched).toBe(true);

		// The policy list shows the one policy...
		const before = await testRequest(`/api/machine_vault/identities/${identityId}/policies`, {
			token: await adminToken(false),
		});
		expect(before.status).toBe(200);
		const beforeBody = await before.json<{ policies: { id: string }[] }>();
		expect(beforeBody.policies.map(row => row.id)).toEqual([policyId]);

		// ...until it is removed.
		const removed = await testRequest(
			`/api/machine_vault/identities/${identityId}/policies/${policyId}`,
			{ method: "DELETE", token: await adminToken(true) },
		);
		expect(removed.status).toBe(200);
		expect((await removed.json<{ removed: boolean }>()).removed).toBe(true);

		const after = await testRequest(`/api/machine_vault/identities/${identityId}/policies`, {
			token: await adminToken(false),
		});
		expect(after.status).toBe(200);
		expect((await after.json<{ policies: unknown[] }>()).policies).toEqual([]);

		// The next inject for that path is denied.
		const denied = await testRequest(injectTarget, {
			method: "POST",
			headers: machineHeaders(device, created.token, { target: injectTarget, body: injectBody }),
			body: injectBody,
		});
		const deniedRaw = await denied.text();
		expect(denied.status).toBe(403);
		const deniedPayload = JSON.parse(deniedRaw) as { code?: string; reason?: string };
		expect(deniedPayload.code).toBe("MACHINE_POLICY_DENIED");
		expect(deniedPayload.reason).toBe("no_policies");
		expect(deniedRaw.includes(SECRET)).toBe(false);
	});

	test("audit filters by identity action and decision", async () => {
		const device = deviceKeyPair();
		const created = await createIdentity(device, "suite-audit", seed.masterUser);
		const identityId = created.identity.id;
		const other = await createIdentity(deviceKeyPair(), "suite-audit-second", seed.masterUser);

		// Activity: one policy change, one allowed inject, one denied read.
		const policy = await testRequest(`/api/machine_vault/identities/${identityId}/policies`, {
			method: "PUT",
			token: await adminToken(true),
			body: { project_id: appId, env_id: "*", path_prefix: "/svc", action: "inject" },
		});
		expect(policy.status).toBe(201);

		const injectTarget = `/api/token_vault/access/${TREE}/inject`;
		const injectBody = { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId };
		const inject = await testRequest(injectTarget, {
			method: "POST",
			headers: machineHeaders(device, created.token, { target: injectTarget, body: injectBody }),
			body: injectBody,
		});
		expect(inject.status).toBe(200);

		const readTarget = `/api/token_vault/access/${TREE}/env?project_id=${appId}&env_id=${envTypeId}&path=/svc/token`;
		const deniedRead = await testRequest(readTarget, {
			headers: machineHeaders(device, created.token, { method: "GET", target: readTarget }),
		});
		expect(deniedRead.status).toBe(403);

		const db = await DB.getInstance();
		const rowsOf = async (identity: string) =>
			await db
				.selectFrom("machine_identity_audit")
				.selectAll()
				.where("identity_id", "=", identity)
				.execute();

		const list = async (query: Record<string, string>) => {
			const res = await testRequest(`/api/machine_vault/audit?${new URLSearchParams(query)}`, {
				token: await adminToken(false),
			});
			expect(res.status).toBe(200);
			return await res.json<{
				entries: { id: string; identity_id: string; action: string; decision: string; reason: string }[];
			}>();
		};

		const all = await list({ identity_id: identityId });
		expect(all.entries.length).toBe((await rowsOf(identityId)).length);
		expect(all.entries.length).toBeGreaterThan(0);
		for (const entry of all.entries) expect(entry.identity_id).toBe(identityId);
		expect(all.entries.some(entry => entry.identity_id === other.identity.id)).toBe(false);

		const byAction = await list({ identity_id: identityId, action: "machine_identity_inject" });
		expect(byAction.entries.length).toBeGreaterThan(0);
		for (const entry of byAction.entries) {
			expect(entry.identity_id).toBe(identityId);
			expect(entry.action).toBe("machine_identity_inject");
		}

		const byDecision = await list({ identity_id: identityId, decision: "deny" });
		expect(byDecision.entries.length).toBeGreaterThan(0);
		for (const entry of byDecision.entries) {
			expect(entry.identity_id).toBe(identityId);
			expect(entry.decision).toBe("deny");
		}

		const combined = await list({
			identity_id: identityId,
			action: "machine_identity_inject",
			decision: "allow",
		});
		expect(combined.entries.length).toBe(1);
		for (const entry of combined.entries) {
			expect(entry.identity_id).toBe(identityId);
			expect(entry.action).toBe("machine_identity_inject");
			expect(entry.decision).toBe("allow");
		}

		// Only matching rows: the ids equal the database result for the same filters.
		const dbFiltered = (await rowsOf(identityId)).filter(
			row => row.action === "machine_identity_inject" && row.decision === "allow",
		);
		expect(combined.entries.map(entry => entry.id).sort()).toEqual(
			dbFiltered.map(row => row.id).sort(),
		);

		// Rows contain no secret bytes.
		const auditRaw = await (
			await testRequest(`/api/machine_vault/audit?identity_id=${identityId}`, {
				token: await adminToken(false),
			})
		).text();
		expect(auditRaw.includes(SECRET)).toBe(false);
		expect(auditRaw.includes(OTHER_SECRET)).toBe(false);
		expect(auditRaw.includes(created.token)).toBe(false);
		expect(auditRaw.includes(device.spki)).toBe(false);

		// Invalid bounds stay a 400.
		const badFrom = await testRequest(
			`/api/machine_vault/audit?identity_id=${identityId}&from=not-a-date`,
			{ token: await adminToken(false) },
		);
		expect(badFrom.status).toBe(400);
		const badTo = await testRequest(
			`/api/machine_vault/audit?identity_id=${identityId}&to=also-not-a-date`,
			{ token: await adminToken(false) },
		);
		expect(badTo.status).toBe(400);
	});

	test("machine audit chain covers deny and a second identity", async () => {
		const firstDevice = deviceKeyPair();
		const secondDevice = deviceKeyPair();
		const first = await createIdentity(firstDevice, "suite-chain-a", seed.masterUser);
		const second = await createIdentity(secondDevice, "suite-chain-b", seed.masterUser);
		expect(first.identity.id).not.toBe(second.identity.id);

		// A deny row for the second identity: an inject with no policy at all.
		const injectTarget = `/api/token_vault/access/${TREE}/inject`;
		const injectBody = { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId };
		const denied = await testRequest(injectTarget, {
			method: "POST",
			headers: machineHeaders(secondDevice, second.token, { target: injectTarget, body: injectBody }),
			body: injectBody,
		});
		expect(denied.status).toBe(403);

		const db = await DB.getInstance();
		const rows = (await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("org_id", "=", seed.org.id)
			.execute()) as unknown as MachineAuditHashFields[];

		// The chain covers a deny row and the second identity of the same org.
		const denyRow = rows.find(
			row => row.identity_id === second.identity.id && row.decision === "deny" && row.entry_hash,
		);
		expect(denyRow).toBeDefined();
		const secondRow = rows.find(row => row.identity_id === second.identity.id && row.entry_hash);
		expect(secondRow).toBeDefined();
		const firstRow = rows.find(row => row.identity_id === first.identity.id && row.entry_hash);
		expect(firstRow).toBeDefined();

		expect(verifyMachineAuditChain(rows)).toBe(true);
		expect(await MachineIdentityService.verifyAuditChain(seed.org.id)).toBe(true);

		// Swapping previous_hash fails the verify helper.
		const hashed = rows.filter(row => row.entry_hash);
		expect(hashed.length).toBeGreaterThan(1);
		const tampered = rows.map(row => ({ ...row }));
		const [head, next] = tampered.filter(row => row.entry_hash);
		const swapped = head.previous_hash;
		head.previous_hash = next.previous_hash;
		next.previous_hash = swapped;
		expect(verifyMachineAuditChain(tampered)).toBe(false);
		// The untampered rows still verify.
		expect(verifyMachineAuditChain(rows)).toBe(true);
	});

	test("step-up, validation and lookup errors map to their status codes", async () => {
		const device = deviceKeyPair();
		const created = await createIdentity(device, "suite-errors", seed.masterUser);
		const identityId = created.identity.id;

		// The create handler maps step-up and rethrows anything else.
		const noStepUp = await testRequest("/api/machine_vault/identities", {
			method: "POST",
			token: await adminToken(false),
			body: { name: "no-step-up", kind: "ci", device_key: device.spki },
		});
		expect(noStepUp.status).toBe(403);
		expect((await noStepUp.json<{ code: string }>()).code).toBe("STEP_UP_REQUIRED");

		const privateKey = await testRequest("/api/machine_vault/identities", {
			method: "POST",
			token: await adminToken(true),
			body: {
				name: "bad-key",
				kind: "ci",
				device_key: "-----BEGIN PRIVATE KEY-----\nxxxx\n-----END PRIVATE KEY-----",
			},
		});
		expect(privateKey.status).toBe(422);

		const shortKey = await testRequest("/api/machine_vault/identities", {
			method: "POST",
			token: await adminToken(true),
			body: { name: "short-key", kind: "ci", device_key: "AAAA" },
		});
		expect(shortKey.status).toBe(422);

		const garbageKey = await testRequest("/api/machine_vault/identities", {
			method: "POST",
			token: await adminToken(true),
			body: {
				name: "garbage-key",
				kind: "ci",
				device_key: Buffer.from("x".repeat(32)).toString("base64"),
			},
		});
		expect(garbageKey.status).toBe(422);

		// Direct service calls cover the input checks the HTTP schema rejects first.
		const caller: TokenVaultCaller = {
			userId: seed.masterUser.id,
			orgId: seed.org.id,
			authType: "user",
			directoryUserId: "",
			clientId: "",
			deviceJkt: "",
			elevatedUntil: new Date(Date.now() + 10 * 60 * 1000),
			machineIdentityId: "",
		};
		await expect(
			MachineIdentityService.create(caller, { name: "", kind: "ci", device_key: device.spki }),
		).rejects.toThrow();
		await expect(
			MachineIdentityService.create(caller, {
				name: "bad-kind",
				kind: "other" as never,
				device_key: device.spki,
			}),
		).rejects.toThrow();
		await expect(
			MachinePolicyService.upsert(caller, identityId, {
				project_id: appId,
				env_id: "*",
				path_prefix: "/svc",
				action: "other" as never,
			}),
		).rejects.toThrow();

		const missingId = randomUUID();
		// Rotate: mapped step-up, then the rethrown lookup failure.
		const rotateNoStepUp = await testRequest(`/api/machine_vault/identities/${identityId}/rotate`, {
			method: "POST",
			token: await adminToken(false),
		});
		expect(rotateNoStepUp.status).toBe(403);
		expect((await rotateNoStepUp.json<{ code: string }>()).code).toBe("STEP_UP_REQUIRED");
		const rotateMissing = await testRequest(`/api/machine_vault/identities/${missingId}/rotate`, {
			method: "POST",
			token: await adminToken(true),
		});
		expect(rotateMissing.status).toBe(404);

		// Revoke: the same two paths.
		const revokeNoStepUp = await testRequest(`/api/machine_vault/identities/${identityId}/revoke`, {
			method: "POST",
			token: await adminToken(false),
		});
		expect(revokeNoStepUp.status).toBe(403);
		expect((await revokeNoStepUp.json<{ code: string }>()).code).toBe("STEP_UP_REQUIRED");
		const revokeMissing = await testRequest(`/api/machine_vault/identities/${missingId}/revoke`, {
			method: "POST",
			token: await adminToken(true),
		});
		expect(revokeMissing.status).toBe(404);

		// Policy upsert and remove: mapped step-up, then the rethrown failure.
		const upsertNoStepUp = await testRequest(`/api/machine_vault/identities/${identityId}/policies`, {
			method: "PUT",
			token: await adminToken(false),
			body: { project_id: appId, env_id: "*", path_prefix: "/svc", action: "inject" },
		});
		expect(upsertNoStepUp.status).toBe(403);
		expect((await upsertNoStepUp.json<{ code: string }>()).code).toBe("STEP_UP_REQUIRED");
		const upsertBadProject = await testRequest(`/api/machine_vault/identities/${identityId}/policies`, {
			method: "PUT",
			token: await adminToken(true),
			body: { project_id: randomUUID(), env_id: "*", path_prefix: "/svc", action: "inject" },
		});
		expect(upsertBadProject.status).toBe(422);

		const removeNoStepUp = await testRequest(
			`/api/machine_vault/identities/${identityId}/policies/${randomUUID()}`,
			{ method: "DELETE", token: await adminToken(false) },
		);
		expect(removeNoStepUp.status).toBe(403);
		expect((await removeNoStepUp.json<{ code: string }>()).code).toBe("STEP_UP_REQUIRED");
		const removeMissing = await testRequest(
			`/api/machine_vault/identities/${identityId}/policies/${randomUUID()}`,
			{ method: "DELETE", token: await adminToken(true) },
		);
		expect(removeMissing.status).toBe(404);

		// A failed external audit notify is logged, never thrown.
		const failingNotify = spyOn(AuditLogService, "notifyAuditSystem").mockImplementation(async () => {
			throw new Error("notify down");
		});
		try {
			const rotate = await testRequest(`/api/machine_vault/identities/${identityId}/rotate`, {
				method: "POST",
				token: await adminToken(true),
			});
			expect(rotate.status).toBe(200);
			const revoke = await testRequest(`/api/machine_vault/identities/${identityId}/revoke`, {
				method: "POST",
				token: await adminToken(true),
			});
			expect(revoke.status).toBe(200);
		} finally {
			failingNotify.mockRestore();
		}
	});

	test("device proof and re-checks fail closed", async () => {
		const device = deviceKeyPair();
		const created = await createIdentity(device, "suite-proof", seed.masterUser);
		const injectTarget = `/api/token_vault/access/${TREE}/inject`;
		const injectBody = { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId };
		const policy = await testRequest(`/api/machine_vault/identities/${created.identity.id}/policies`, {
			method: "PUT",
			token: await adminToken(true),
			body: { project_id: appId, env_id: "*", path_prefix: "/svc", action: "inject" },
		});
		expect(policy.status).toBe(201);

		// No device proof at all.
		const noProof = await testRequest(injectTarget, {
			method: "POST",
			headers: { Authorization: `Bearer ${created.token}` },
			body: injectBody,
		});
		expect(noProof.status).toBe(403);
		expect((await noProof.json<{ code: string }>()).code).toBe("DEVICE_PROOF_REQUIRED");

		// Signature bytes that are not a signature at all.
		const badSignature = await testRequest(injectTarget, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${created.token}`,
				"x-device-proof": Buffer.from("not a signature").toString("base64"),
				"x-device-timestamp": String(Math.floor(Date.now() / 1000)),
			},
			body: injectBody,
		});
		expect(badSignature.status).toBe(403);
		expect((await badSignature.json<{ code: string }>()).code).toBe("DEVICE_KEY_MISMATCH");

		// A stored device key that is not a usable public key fails closed too.
		const brokenKeyDevice = deviceKeyPair();
		const brokenKeyIdentity = await createIdentity(brokenKeyDevice, "suite-proof-broken-key", seed.masterUser);
		const db = await DB.getInstance();
		await db
			.updateTable("machine_identity")
			.set({ device_key: Buffer.from("x".repeat(32)).toString("base64") })
			.where("id", "=", brokenKeyIdentity.identity.id)
			.execute();
		const brokenKey = await testRequest(injectTarget, {
			method: "POST",
			headers: machineHeaders(brokenKeyDevice, brokenKeyIdentity.token, {
				target: injectTarget,
				body: injectBody,
			}),
			body: injectBody,
		});
		expect(brokenKey.status).toBe(403);
		expect((await brokenKey.json<{ code: string }>()).code).toBe("DEVICE_KEY_MISMATCH");

		// An unusable timestamp, then a stale one.
		const zeroTimestamp = await testRequest(injectTarget, {
			method: "POST",
			headers: machineHeaders(device, created.token, {
				target: injectTarget,
				body: injectBody,
				timestamp: "0",
			}),
			body: injectBody,
		});
		expect(zeroTimestamp.status).toBe(403);
		expect((await zeroTimestamp.json<{ code: string }>()).code).toBe("DEVICE_PROOF_STALE");

		const staleTimestamp = await testRequest(injectTarget, {
			method: "POST",
			headers: machineHeaders(device, created.token, {
				target: injectTarget,
				body: injectBody,
				timestamp: Math.floor(Date.now() / 1000) - 1000,
			}),
			body: injectBody,
		});
		expect(staleTimestamp.status).toBe(403);
		expect((await staleTimestamp.json<{ code: string }>()).code).toBe("DEVICE_PROOF_STALE");

		// A malformed machine token and a well-formed unknown one.
		const malformed = await testRequest(injectTarget, {
			method: "POST",
			headers: { Authorization: "Bearer miv1.." },
			body: injectBody,
		});
		expect(malformed.status).toBe(401);
		const unknown = await testRequest(injectTarget, {
			method: "POST",
			headers: { Authorization: `Bearer miv1.${randomUUID()}.unknownsecret` },
			body: injectBody,
		});
		expect(unknown.status).toBe(401);

		// Revocation, expiry, and rotation landing between verification and the
		// secret read still fail closed.
		for (const scenario of ["revoked", "expired", "rotated"] as const) {
			const freshDevice = deviceKeyPair();
			const fresh = await createIdentity(freshDevice, `suite-recheck-${scenario}`, seed.masterUser);
			const freshPolicy = await testRequest(
				`/api/machine_vault/identities/${fresh.identity.id}/policies`,
				{
					method: "PUT",
					token: await adminToken(true),
					body: { project_id: appId, env_id: "*", path_prefix: "/svc", action: "inject" },
				},
			);
			expect(freshPolicy.status).toBe(201);

			const db = await DB.getInstance();
			const realScope = AccessTreeService.machineScope;
			const flip = spyOn(AccessTreeService, "machineScope").mockImplementation(async (...args) => {
				if (scenario === "revoked") {
					await db
						.updateTable("machine_identity")
						.set({ status: "revoked", revoked_at: new Date(), updated_at: new Date() })
						.where("id", "=", fresh.identity.id)
						.execute();
				} else if (scenario === "expired") {
					await db
						.updateTable("machine_identity")
						.set({ token_expires_at: new Date(Date.now() - 1000) })
						.where("id", "=", fresh.identity.id)
						.execute();
				} else {
					await db
						.updateTable("machine_identity")
						.set({ token_hash: sha256Hex("rotated-away"), updated_at: new Date() })
						.where("id", "=", fresh.identity.id)
						.execute();
				}
				return realScope.apply(AccessTreeService, args);
			});
			try {
				const res = await testRequest(injectTarget, {
					method: "POST",
					headers: machineHeaders(freshDevice, fresh.token, { target: injectTarget, body: injectBody }),
					body: injectBody,
				});
				expect(res.status).toBe(401);
			} finally {
				flip.mockRestore();
			}
		}
	});

	test("machine gate error paths deny and fail closed", async () => {
		const device = deviceKeyPair();
		const created = await createIdentity(device, "suite-gate", seed.masterUser);
		for (const action of ["inject", "read"] as const) {
			const policy = await testRequest(`/api/machine_vault/identities/${created.identity.id}/policies`, {
				method: "PUT",
				token: await adminToken(true),
				body: { project_id: appId, env_id: "*", path_prefix: "/svc", action },
			});
			expect(policy.status).toBe(201);
		}
		const injectTarget = `/api/token_vault/access/${TREE}/inject`;
		const injectBody = { host: HOST, path: "/svc/token", project_id: appId, env_id: envTypeId };

		// A body that is not JSON at all fails closed before any policy is read.
		const { app } = await import("@/app");
		const rawBody = "not-json";
		const rawProof = proofFor(device, { target: injectTarget, body: rawBody });
		const rawRes = await app.request(`http://localhost${injectTarget}`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${created.token}`,
				"x-device-proof": rawProof.deviceProof,
				"x-device-timestamp": String(rawProof.deviceTimestamp),
			},
			body: rawBody,
		});
		expect(rawRes.status).toBe(422);

		// An uncanonicalizable path is a deny and a validation error.
		const badPath = { host: HOST, path: "/svc/%zz", project_id: appId, env_id: envTypeId };
		const invalid = await testRequest(injectTarget, {
			method: "POST",
			headers: machineHeaders(device, created.token, { target: injectTarget, body: badPath }),
			body: badPath,
		});
		expect(invalid.status).toBe(422);

		// A tree that does not exist is an audited deny and a 404.
		const missingTarget = "/api/token_vault/access/NoSuchTree/inject";
		const noTree = await testRequest(missingTarget, {
			method: "POST",
			headers: machineHeaders(device, created.token, { target: missingTarget, body: injectBody }),
			body: injectBody,
		});
		expect(noTree.status).toBe(404);

		// A claimed env that disagrees with the tree is env_mismatch.
		const wrongEnv = { host: HOST, path: "/svc/token", project_id: appId, env_id: "other-env" };
		const envBad = await testRequest(injectTarget, {
			method: "POST",
			headers: machineHeaders(device, created.token, { target: injectTarget, body: wrongEnv }),
			body: wrongEnv,
		});
		expect(envBad.status).toBe(403);
		expect((await envBad.json<{ reason: string }>()).reason).toBe("env_mismatch");

		// The read-side denial carries the read message.
		const readBadTarget = `/api/token_vault/access/${TREE}/env?project_id=other-app&env_id=${envTypeId}&path=/svc/token`;
		const readBad = await testRequest(readBadTarget, {
			headers: machineHeaders(device, created.token, { method: "GET", target: readBadTarget }),
		});
		expect(readBad.status).toBe(403);
		expect((await readBad.json<{ reason: string }>()).reason).toBe("project_mismatch");

		// queryRecordOf keeps only the string values.
		const queryBody = {
			host: HOST,
			path: "/svc/token",
			project_id: appId,
			env_id: envTypeId,
			query: { EXAMPLE: "one", count: 2 },
		};
		const withQuery = await testRequest(injectTarget, {
			method: "POST",
			headers: machineHeaders(device, created.token, { target: injectTarget, body: queryBody }),
			body: queryBody,
		});
		expect(withQuery.status).toBe(200);

		// A vault throw is a failed read: one deny row and a 500. A failing
		// audit write on top of it is logged instead of thrown.
		const brokenInject = spyOn(AccessTreeService, "inject").mockImplementation(async () => {
			throw new Error("vault unavailable");
		});
		const brokenAudit = spyOn(MachineIdentityService, "writeAudit").mockImplementation(async () => {
			throw new Error("audit down");
		});
		try {
			const failed = await testRequest(injectTarget, {
				method: "POST",
				headers: machineHeaders(device, created.token, { target: injectTarget, body: injectBody }),
				body: injectBody,
			});
			expect(failed.status).toBe(500);
		} finally {
			brokenInject.mockRestore();
			brokenAudit.mockRestore();
		}

		// The same holds for the env read.
		const envTarget = `/api/token_vault/access/${TREE}/env?project_id=${appId}&env_id=${envTypeId}&path=/svc/token`;
		const brokenEnv = spyOn(AccessTreeService, "env").mockImplementation(async () => {
			throw new Error("vault unavailable");
		});
		const brokenEnvAudit = spyOn(MachineIdentityService, "writeAudit").mockImplementation(async () => {
			throw new Error("audit down");
		});
		try {
			const failedEnv = await testRequest(envTarget, {
				headers: machineHeaders(device, created.token, { method: "GET", target: envTarget }),
			});
			expect(failedEnv.status).toBe(500);
		} finally {
			brokenEnv.mockRestore();
			brokenEnvAudit.mockRestore();
		}
	});
});
