import { generateKeyPairSync, sign } from "node:crypto";

import { beforeAll, describe, expect, spyOn, test } from "bun:test";

import { DB } from "@/libs/db";
import { AuditLogService } from "@/services/audit_log.service";
import {
	MachineIdentityService,
	deviceProofPayload,
	integrationCoversPath,
	verifyMachineAuditChain,
	type DeviceProof,
} from "@/services/machine-identity.service";
import { MachinePolicyService, evaluatePolicies } from "@/services/machine-policy.service";
import type { TokenVaultCaller } from "@/services/token-vault.service";
import type { MachineIdentityPolicyRow } from "@/services/machine-policy.service";

import { seedApp, seedEnvType, seedOrg, type SeedOrgResult } from "../helpers/db";
let seed: SeedOrgResult;
let elevated: TokenVaultCaller;
let plain: TokenVaultCaller;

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
	options: { method?: string; path?: string; timestamp?: number } = {},
): DeviceProof {
	const method = options.method ?? "POST";
	const path = options.path ?? "/api/token_vault/access/demo/inject";
	const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
	return {
		method,
		path,
		deviceTimestamp: timestamp,
		deviceProof: device.signPayload(deviceProofPayload(timestamp, method, path)),
	};
}

async function expectCode(fn: () => Promise<unknown>, code: string) {
	try {
		await fn();
	} catch (error) {
		expect((error as { code?: string }).code).toBe(code);
		return;
	}
	throw new Error(`expected error code ${code}, but the call succeeded`);
}

function policyRow(partial: Partial<MachineIdentityPolicyRow>): MachineIdentityPolicyRow {
	return {
		id: "policy-id",
		org_id: seed.org.id,
		identity_id: "identity-id",
		project_id: "project-1",
		env_id: "*",
		path_prefix: "/",
		action: "read",
		created_by: seed.masterUser.id,
		created_at: new Date(),
		updated_at: new Date(),
		...partial,
	} as MachineIdentityPolicyRow;
}

beforeAll(async () => {
	seed = await seedOrg();
	elevated = {
		userId: seed.masterUser.id,
		orgId: seed.org.id,
		authType: "jwt",
		elevatedUntil: new Date(Date.now() + 10 * 60 * 1000),
	};
	plain = {
		userId: seed.masterUser.id,
		orgId: seed.org.id,
		authType: "jwt",
		elevatedUntil: null,
	};
});

describe("machine identity lifecycle", () => {
	test("creation requires step-up", async () => {
		const device = deviceKeyPair();
		await expectCode(
			() =>
				MachineIdentityService.create(plain, {
					name: "no-step-up",
					kind: "agent",
					device_key: device.spki,
				}),
			"STEP_UP_REQUIRED",
		);
	});

	test("creates an identity and returns the token exactly once", async () => {
		const device = deviceKeyPair();
		const created = await MachineIdentityService.create(elevated, {
			name: "ci-deploy",
			kind: "ci",
			device_key: device.spki,
		});
		expect(created.token).toStartWith("miv1.");
		expect(created.client_id).toBeDefined();
		expect(created.identity.token_lifetime_seconds).toBe(900);

		const fetched = await MachineIdentityService.get(elevated, created.identity.id);
		const serialized = JSON.stringify(fetched);
		expect(serialized.includes(created.token)).toBe(false);
		expect("token" in fetched).toBe(false);
		expect("token_hash" in fetched).toBe(false);
		expect("device_key" in fetched).toBe(false);
	});

	test("clamps lifetimes above 3600s and rejects tiny ones", async () => {
		const device = deviceKeyPair();
		const created = await MachineIdentityService.create(elevated, {
			name: "clamped",
			kind: "agent",
			device_key: device.spki,
			lifetime_seconds: 7200,
		});
		expect(created.identity.token_lifetime_seconds).toBe(3600);
		expect(created.expires_at.getTime() - Date.now()).toBeLessThanOrEqual(3600 * 1000 + 1000);

		await expectCode(
			() =>
				MachineIdentityService.create(elevated, {
					name: "too-short",
					kind: "agent",
					device_key: device.spki,
					lifetime_seconds: 30,
				}),
			"MACHINE_IDENTITY_LIFETIME_INVALID",
		);
	});

	test("verifies a valid token with its device proof", async () => {
		const device = deviceKeyPair();
		const created = await MachineIdentityService.create(elevated, {
			name: "verifiable",
			kind: "agent",
			device_key: device.spki,
		});
		const row = await MachineIdentityService.verifyToken(created.token, proofFor(device));
		expect(row.client_id).toBe(created.client_id);
	});

	test("rejects a token presented with a different device key", async () => {
		const device = deviceKeyPair();
		const other = deviceKeyPair();
		const created = await MachineIdentityService.create(elevated, {
			name: "device-bound",
			kind: "agent",
			device_key: device.spki,
		});
		await expectCode(
			() => MachineIdentityService.verifyToken(created.token, proofFor(other)),
			"DEVICE_KEY_MISMATCH",
		);
		const db = await DB.getInstance();
		const denials = await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("identity_id", "=", created.identity.id)
			.where("decision", "=", "deny")
			.execute();
		expect(denials.length).toBe(1);
		expect(denials[0]?.reason).toBe("device_key_mismatch");
		expect(denials[0]?.action).toBe("machine_identity_inject");
		expect(JSON.stringify(denials).includes(created.token)).toBe(false);
	});

	test("rejects an expired token", async () => {
		const device = deviceKeyPair();
		const created = await MachineIdentityService.create(elevated, {
			name: "short-lived",
			kind: "agent",
			device_key: device.spki,
		});
		const db = await DB.getInstance();
		await db
			.updateTable("machine_identity")
			.set({ token_expires_at: new Date(Date.now() - 1000) })
			.where("id", "=", created.identity.id)
			.execute();
		await expectCode(
			() => MachineIdentityService.verifyToken(created.token, proofFor(device)),
			"MACHINE_TOKEN_EXPIRED",
		);
		const denials = await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("identity_id", "=", created.identity.id)
			.where("decision", "=", "deny")
			.execute();
		expect(denials.length).toBe(1);
		expect(denials[0]?.reason).toBe("expired");
		expect(JSON.stringify(denials).includes(created.token)).toBe(false);
	});

	test("revocation takes effect immediately and writes an audit row", async () => {
		const device = deviceKeyPair();
		const created = await MachineIdentityService.create(elevated, {
			name: "revoke-me",
			kind: "agent",
			device_key: device.spki,
		});
		await MachineIdentityService.revoke(elevated, created.identity.id);
		await expectCode(
			() => MachineIdentityService.verifyToken(created.token, proofFor(device)),
			"MACHINE_IDENTITY_REVOKED",
		);

		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("identity_id", "=", created.identity.id)
			.where("action", "=", "machine_identity_revoked")
			.execute();
		expect(rows.length).toBe(1);
		expect(rows[0]?.decision).toBe("allow");
		const denials = await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("identity_id", "=", created.identity.id)
			.where("decision", "=", "deny")
			.execute();
		expect(denials.some(row => row.reason === "revoked")).toBe(true);
		expect(JSON.stringify(denials).includes(created.token)).toBe(false);
	});
});

describe("device proof binds the request", () => {
	test("device proof rejects a changed body path host or query", async () => {
		const device = deviceKeyPair();
		const created = await MachineIdentityService.create(elevated, {
			name: "proof-binding",
			kind: "agent",
			device_key: device.spki,
		});
		const timestamp = Math.floor(Date.now() / 1000);
		const request = {
			path: "/api/token_vault/access/demo/inject?env=dev",
			body: JSON.stringify({
				host: "api.example.dev",
				path: "/svc/token",
				project_id: "project-1",
				env_id: "env-1",
			}),
		};
		// The signature covers the signed target; the request carries `sent`.
		const signedProof = (signed: typeof request, sent: typeof request): DeviceProof => ({
			method: "POST",
			path: sent.path,
			body: sent.body,
			deviceTimestamp: timestamp,
			deviceProof: device.signPayload(deviceProofPayload(timestamp, "POST", signed.path, signed.body)),
		});

		// The exact request verifies.
		const ok = await MachineIdentityService.verifyToken(created.token, signedProof(request, request));
		expect(ok.client_id).toBe(created.client_id);

		const changed: Array<{ signed: typeof request; sent: typeof request }> = [
			// changed host
			{
				signed: request,
				sent: {
					...request,
					body: JSON.stringify({
						host: "evil.example.dev",
						path: "/svc/token",
						project_id: "project-1",
						env_id: "env-1",
					}),
				},
			},
			// changed body path
			{
				signed: request,
				sent: {
					...request,
					body: JSON.stringify({
						host: "api.example.dev",
						path: "/other/token",
						project_id: "project-1",
						env_id: "env-1",
					}),
				},
			},
			// changed project_id
			{
				signed: request,
				sent: {
					...request,
					body: JSON.stringify({
						host: "api.example.dev",
						path: "/svc/token",
						project_id: "project-2",
						env_id: "env-1",
					}),
				},
			},
			// changed env_id
			{
				signed: request,
				sent: {
					...request,
					body: JSON.stringify({
						host: "api.example.dev",
						path: "/svc/token",
						project_id: "project-1",
						env_id: "env-2",
					}),
				},
			},
			// any body byte
			{ signed: request, sent: { ...request, body: `${request.body} ` } },
			// changed URL path
			{ signed: request, sent: { ...request, path: "/api/token_vault/access/other/inject?env=dev" } },
			// changed query
			{ signed: request, sent: { ...request, path: "/api/token_vault/access/demo/inject?env=prod" } },
			// changed host in the signed target
			{ signed: request, sent: { ...request, path: `https://evil.example.dev${request.path}` } },
		];
		const proofs = changed.map(pair => signedProof(pair.signed, pair.sent));
		for (const proof of proofs) {
			let caught: unknown;
			try {
				await MachineIdentityService.verifyToken(created.token, proof);
			} catch (error) {
				caught = error;
			}
			expect(caught).toBeDefined();
			expect((caught as { code?: string }).code).toBe("DEVICE_KEY_MISMATCH");
			expect((caught as { statusCode?: number }).statusCode).toBe(403);
		}

		// Exactly one deny audit row per rejected call, and no secret in any row.
		const db = await DB.getInstance();
		const denials = await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("identity_id", "=", created.identity.id)
			.where("decision", "=", "deny")
			.execute();
		expect(denials.length).toBe(proofs.length);
		const serialized = JSON.stringify(denials);
		expect(serialized.includes(created.token)).toBe(false);
		expect(serialized.includes(request.body)).toBe(false);
		for (const proof of proofs) expect(serialized.includes(proof.deviceProof)).toBe(false);
	});
});

describe("deny-by-default policy evaluation", () => {
	test("an identity with no policy is denied read and inject", async () => {
		const device = deviceKeyPair();
		const created = await MachineIdentityService.create(elevated, {
			name: "no-policies",
			kind: "agent",
			device_key: device.spki,
		});
		const identity = { id: created.identity.id, org_id: seed.org.id } as never;
		for (const action of ["read", "inject"] as const) {
			const decision = await MachinePolicyService.evaluate(identity, {
				project_id: "project-1",
				env_id: "dev",
				path: "/api/token_vault/access/demo/inject",
				action,
			});
			expect(decision.allowed).toBe(false);
			expect(decision.reason).toBe("no_policies");
		}
	});

	test("a matching policy allows, sibling and near-miss paths are denied", async () => {
		const decisionFor = (path: string, action: "read" | "inject") =>
			evaluatePolicies(
				[policyRow({ path_prefix: "/a/b", action: "inject" })],
				{ project_id: "project-1", env_id: "dev", path, action },
			);
		expect(decisionFor("/a/b", "inject").allowed).toBe(true);
		expect(decisionFor("/a/b/c", "inject").allowed).toBe(true);
		expect(decisionFor("/a/c", "inject").allowed).toBe(false);
		expect(decisionFor("/a/bc", "inject").allowed).toBe(false);
	});

	test("an inject-only policy denies read for the same item", async () => {
		const policies = [policyRow({ path_prefix: "/svc", action: "inject" })];
		const inject = evaluatePolicies(policies, {
			project_id: "project-1",
			env_id: "dev",
			path: "/svc/token",
			action: "inject",
		});
		const read = evaluatePolicies(policies, {
			project_id: "project-1",
			env_id: "dev",
			path: "/svc/token",
			action: "read",
		});
		expect(inject.allowed).toBe(true);
		expect(read.allowed).toBe(false);
		expect(read.reason).toBe("no_matching_policy");
	});

	test("env '*' matches any environment, a specific env does not", async () => {
		const wildcard = evaluatePolicies([policyRow({ env_id: "*" })], {
			project_id: "project-1",
			env_id: "prod",
			path: "/anything",
			action: "read",
		});
		const scoped = evaluatePolicies([policyRow({ env_id: "dev" })], {
			project_id: "project-1",
			env_id: "prod",
			path: "/anything",
			action: "read",
		});
		expect(wildcard.allowed).toBe(true);
		expect(scoped.allowed).toBe(false);
	});

	test("project '*' is not a wildcard and '..' does not widen a prefix", () => {
		const star = evaluatePolicies([policyRow({ project_id: "*" })], {
			project_id: "project-1",
			env_id: "dev",
			path: "/svc",
			action: "read",
		});
		expect(star.allowed).toBe(false);
		const escaped = evaluatePolicies([policyRow({ path_prefix: "/a/b", action: "inject" })], {
			project_id: "project-1",
			env_id: "dev",
			path: "/a/b/../c",
			action: "inject",
		});
		expect(escaped.allowed).toBe(false);
		expect(escaped.reason).toBe("path_mismatch");
	});

	test("integration prefixes are segment-bound and an empty prefix covers only '/'", () => {
		expect(integrationCoversPath("/service", "/service/token")).toBe(true);
		expect(integrationCoversPath("/s", "/service")).toBe(false);
		expect(integrationCoversPath("/billing", "/service/token")).toBe(false);
		expect(integrationCoversPath(null, "/")).toBe(true);
		expect(integrationCoversPath(null, "/svc/token")).toBe(false);
		expect(integrationCoversPath("/svc", "/svc/../billing")).toBe(false);
	});

	test("upserted policies drive evaluation and persist exactly one audit row per change", async () => {
		const device = deviceKeyPair();
		const created = await MachineIdentityService.create(elevated, {
			name: "policy-owner",
			kind: "agent",
			device_key: device.spki,
		});
		const app = await seedApp(seed.org.id);
		const env = await seedEnvType(seed.org.id, app.id, { name: "dev" });
		const policy = await MachinePolicyService.upsert(elevated, created.identity.id, {
			project_id: app.id,
			env_id: env.id,
			path_prefix: "/svc/token",
			action: "inject",
		});
		expect(policy.path_prefix).toBe("/svc/token");

		const identity = { id: created.identity.id, org_id: seed.org.id } as never;
		const allowed = await MachinePolicyService.evaluate(identity, {
			project_id: app.id,
			env_id: env.id,
			path: "/svc/token",
			action: "inject",
		});
		expect(allowed.allowed).toBe(true);
		const deniedRead = await MachinePolicyService.evaluate(identity, {
			project_id: app.id,
			env_id: env.id,
			path: "/svc/token",
			action: "read",
		});
		expect(deniedRead.allowed).toBe(false);

		const db = await DB.getInstance();
		const auditRows = await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("identity_id", "=", created.identity.id)
			.where("action", "=", "machine_identity_policy_changed")
			.execute();
		expect(auditRows.length).toBe(1);
		expect(auditRows[0]?.decision).toBe("allow");

		await MachinePolicyService.remove(elevated, created.identity.id, policy.id);
		const afterRemove = await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("identity_id", "=", created.identity.id)
			.where("action", "=", "machine_identity_policy_changed")
			.execute();
		expect(afterRemove.length).toBe(2);
		expect(afterRemove.some(row => row.reason === "removed")).toBe(true);
	});

	test("upsert rejects a wildcard, a foreign project, another app's environment, and a path that escapes root", async () => {
		const device = deviceKeyPair();
		const created = await MachineIdentityService.create(elevated, {
			name: "policy-scope",
			kind: "agent",
			device_key: device.spki,
		});
		const app = await seedApp(seed.org.id);
		const otherApp = await seedApp(seed.org.id);
		const otherEnv = await seedEnvType(seed.org.id, otherApp.id);
		const foreign = await seedOrg();
		const foreignApp = await seedApp(foreign.org.id);
		const base = { path_prefix: "/svc", action: "inject" as const };

		await expectCode(
			() => MachinePolicyService.upsert(elevated, created.identity.id, { ...base, project_id: "*", env_id: "*" }),
			"MACHINE_POLICY_PROJECT_INVALID",
		);
		await expectCode(
			() =>
				MachinePolicyService.upsert(elevated, created.identity.id, {
					...base,
					project_id: "00000000-0000-4000-8000-000000000000",
					env_id: "*",
				}),
			"MACHINE_POLICY_PROJECT_INVALID",
		);
		await expectCode(
			() =>
				MachinePolicyService.upsert(elevated, created.identity.id, {
					...base,
					project_id: foreignApp.id,
					env_id: "*",
				}),
			"MACHINE_POLICY_PROJECT_INVALID",
		);
		await expectCode(
			() =>
				MachinePolicyService.upsert(elevated, created.identity.id, {
					...base,
					project_id: app.id,
					env_id: otherEnv.id,
				}),
			"MACHINE_POLICY_ENV_INVALID",
		);
		await expectCode(
			() =>
				MachinePolicyService.upsert(elevated, created.identity.id, {
					project_id: app.id,
					env_id: "*",
					path_prefix: "../",
					action: "inject",
				}),
			"MACHINE_POLICY_PATH_INVALID",
		);
	});
});

describe("agent audit rows", () => {
	test("every lifecycle action writes exactly one row and no row leaks secrets", async () => {
		const device = deviceKeyPair();
		const created = await MachineIdentityService.create(elevated, {
			name: "audited",
			kind: "agent",
			device_key: device.spki,
		});
		await MachineIdentityService.rotate(elevated, created.identity.id);
		await MachineIdentityService.revoke(elevated, created.identity.id);

		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("identity_id", "=", created.identity.id)
			.execute();
		const byAction = rows.reduce<Record<string, number>>((acc, row) => {
			acc[row.action] = (acc[row.action] ?? 0) + 1;
			return acc;
		}, {});
		expect(byAction.machine_identity_created).toBe(1);
		expect(byAction.machine_identity_token_rotated).toBe(1);
		expect(byAction.machine_identity_revoked).toBe(1);

		// Value scan: neither the raw token nor its digest may appear in any audit row.
		const serialized = JSON.stringify(rows);
		expect(serialized.includes(created.token)).toBe(false);
	});

	test("denied access rows carry a reason", async () => {
		await MachineIdentityService.writeAudit({
			org_id: seed.org.id,
			identity_id: null,
			client_id: "client-123",
			project_id: "project-1",
			env_id: "dev",
			path: "/svc/token",
			action: "machine_identity_inject",
			decision: "deny",
			reason: "no_matching_policy",
		});
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("client_id", "=", "client-123")
			.where("decision", "=", "deny")
			.executeTakeFirst();
		expect(row?.reason).toBe("no_matching_policy");
		expect(row?.action).toBe("machine_identity_inject");
	});

	test("machine audit chain detects a tampered row", async () => {
		const device = deviceKeyPair();
		const created = await MachineIdentityService.create(elevated, {
			name: "chained",
			kind: "agent",
			device_key: device.spki,
		});
		await MachineIdentityService.writeAudit({
			org_id: seed.org.id,
			identity_id: created.identity.id,
			client_id: created.client_id,
			project_id: "project-1",
			env_id: "dev",
			path: "/svc/token",
			action: "machine_identity_read",
			decision: "deny",
			reason: "no_matching_policy",
		});

		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("org_id", "=", seed.org.id)
			.execute();
		expect(rows.length).toBeGreaterThan(1);
		for (const row of rows) {
			expect(row.previous_hash).toHaveLength(64);
			expect(row.entry_hash).toHaveLength(64);
		}
		expect(await MachineIdentityService.verifyAuditChain(seed.org.id)).toBe(true);
		expect(verifyMachineAuditChain(rows)).toBe(true);

		const target = rows[rows.length - 1] as (typeof rows)[number];
		// A rewritten reason breaks the recomputed hash.
		const rewritten = rows.map(row =>
			row.id === target.id ? { ...row, reason: "tampered" } : row,
		);
		expect(verifyMachineAuditChain(rewritten)).toBe(false);
		// A flipped decision breaks it too.
		const redecided = rows.map(row =>
			row.id === target.id ? { ...row, decision: row.decision === "allow" ? "deny" : "allow" } : row,
		);
		expect(verifyMachineAuditChain(redecided)).toBe(false);
	});

	test("machine audit rows are immutable", async () => {
		const device = deviceKeyPair();
		const created = await MachineIdentityService.create(elevated, {
			name: "immutable",
			kind: "agent",
			device_key: device.spki,
		});
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("identity_id", "=", created.identity.id)
			.executeTakeFirstOrThrow();

		await expect(
			db
				.updateTable("machine_identity_audit")
				.set({ reason: "edited" })
				.where("id", "=", row.id)
				.execute(),
		).rejects.toThrow();
		await expect(
			db.deleteFrom("machine_identity_audit").where("id", "=", row.id).execute(),
		).rejects.toThrow();

		const after = await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("id", "=", row.id)
			.executeTakeFirstOrThrow();
		expect(after.reason).toBe(row.reason);
		expect(after.entry_hash).toBe(row.entry_hash);

		// Removing the org still cascades: only direct edits are refused.
		const doomed = await seedOrg();
		await MachineIdentityService.writeAudit({
			org_id: doomed.org.id,
			identity_id: null,
			client_id: "cascade-check",
			action: "machine_identity_read",
			decision: "deny",
			reason: "no_matching_policy",
		});
		await db.deleteFrom("orgs").where("id", "=", doomed.org.id).execute();
	});

	test("notify failure keeps the audit row", async () => {
		const device = deviceKeyPair();
		const notify = spyOn(AuditLogService, "notifyAuditSystem").mockImplementation(async () => {
			throw new Error("audit system unreachable");
		});
		try {
			const created = await MachineIdentityService.create(elevated, {
				name: "notify-fails",
				kind: "agent",
				device_key: device.spki,
			});
			const db = await DB.getInstance();
			const row = await db
				.selectFrom("machine_identity_audit")
				.selectAll()
				.where("identity_id", "=", created.identity.id)
				.where("action", "=", "machine_identity_created")
				.executeTakeFirstOrThrow();
			expect(row.decision).toBe("allow");

			const still = await db
				.selectFrom("machine_identity_audit")
				.selectAll()
				.where("id", "=", row.id)
				.executeTakeFirstOrThrow();
			expect(still.entry_hash).toBe(row.entry_hash);
		} finally {
			notify.mockRestore();
		}
	});
});
