/**
 * Lease and rotation proofs for Agent Vault (DEV-192, AV-2):
 * `envsync-enterprise/services/vault-policy.service.ts`,
 * `envsync-enterprise/services/dynamic_secret.service.ts`, and
 * `envsync-enterprise/services/rotation.service.ts`.
 *
 * Three named flows: a vault policy that matches one resource with a deny
 * that stays local, one issue -> use -> revoke lease flow whose audit rows
 * hold no credential, and one scheduled rotation that mints a single version
 * and skips a null schedule. Every database driver is mocked, so the only
 * socket is the isolated test database. No test asserts that a stored `*`
 * matches; wildcards fail closed.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import crypto from "node:crypto";

import {
	DynamicSecretService,
	DEFAULT_TTL_SECONDS,
} from "envsync-enterprise/services/dynamic_secret.service.ts";
import { PostgresEngine } from "envsync-enterprise/services/dynamic-secret-engines/postgres.ts";
import { EgressAllowlistService } from "envsync-enterprise/services/egress.service.ts";
import { getRotationEngine } from "envsync-enterprise/services/rotation-engines/index.ts";
import { RotationSchedulerWorker } from "envsync-enterprise/services/rotation-scheduler.worker.ts";
import { RotationService } from "envsync-enterprise/services/rotation.service.ts";
import {
	VaultPolicyService,
	type VaultPolicyAction,
} from "envsync-enterprise/services/vault-policy.service.ts";

import { AuditLogService } from "envsync-api/ports/services";

import { generateKeyPair } from "@/helpers/key-store";

import { cleanupDB, getDB, seedApp, seedEnvType, seedOrg, type SeedOrgResult } from "../helpers/db";

const ENGINE_PASSWORD = "lease-rotation-engine-admin-password";
const LEASE_PASSWORD = "lease-rotation-lease-password";
const ROTATED_CREDENTIAL = "lease-rotation-rotated-password";
const ADMIN_PASSWORD = "lease-rotation-rotation-admin-password";

let seed: SeedOrgResult;
const originalGenerate = PostgresEngine.prototype.generateCredentials;
const originalRevoke = PostgresEngine.prototype.revokeCredentials;
let seenGenerate: Record<string, unknown> | null = null;
let seenRevoke: { config: Record<string, unknown>; credential: Record<string, unknown> } | null = null;

const rotationEngine = getRotationEngine("postgres");
const originalRotationValidate = rotationEngine.validateConfig;
const originalRotationGenerate = rotationEngine.generateCredential;
const originalRotationRevoke = rotationEngine.revokeCredential;
let seenRotationConfig: { connectionConfig: Record<string, unknown> } | null = null;
let seenRotationRevokes: string[] = [];
let rotationGenerateCalls = 0;

beforeEach(async () => {
	await cleanupDB();
	seed = await seedOrg();
	// Grandfather the fixture dial host: the egress allowlist rejects
	// unlisted hosts before any engine runs.
	await EgressAllowlistService.grandfatherHost(seed.org.id, "db.internal");
	seenGenerate = null;
	seenRevoke = null;
	seenRotationConfig = null;
	seenRotationRevokes = [];
	rotationGenerateCalls = 0;

	PostgresEngine.prototype.generateCredentials = async function (config) {
		seenGenerate = config;
		return {
			username: "envsync_rotation_user",
			password: LEASE_PASSWORD,
			host: "db.internal",
			port: 5432,
			database: "app",
			connection_string: `postgresql://envsync_rotation_user:${LEASE_PASSWORD}@db.internal:5432/app`,
		};
	};
	PostgresEngine.prototype.revokeCredentials = async function (config, credential) {
		seenRevoke = { config, credential: credential as Record<string, unknown> };
	};
	rotationEngine.validateConfig = () => {};
	rotationEngine.generateCredential = async config => {
		seenRotationConfig = config;
		rotationGenerateCalls += 1;
		return { credential: ROTATED_CREDENTIAL };
	};
	rotationEngine.revokeCredential = async (_config, credential) => {
		seenRotationRevokes.push(credential);
	};
});

afterEach(() => {
	PostgresEngine.prototype.generateCredentials = originalGenerate;
	PostgresEngine.prototype.revokeCredentials = originalRevoke;
	rotationEngine.validateConfig = originalRotationValidate;
	rotationEngine.generateCredential = originalRotationGenerate;
	rotationEngine.revokeCredential = originalRotationRevoke;
});

function engineConfig(password: string) {
	return {
		host: "db.internal",
		port: 5432,
		database: "app",
		superuser: { username: "dynroot", password },
		creation_statements: ["SELECT 1"],
	};
}

/**
 * Deny-by-default: grant the given actions on one concrete resource.
 * Wildcard rows match nothing, so every fixture is per-resource.
 */
async function allowActions(
	resource: string,
	actions: readonly VaultPolicyAction[] = ["issue", "use", "revoke"],
	subject: string = seed.masterUser.id,
) {
	for (const action of actions) {
		await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject,
			action,
			resource,
		});
	}
}

async function auditRows() {
	const db = await getDB();
	return db.selectFrom("audit_log").selectAll().where("org_id", "=", seed.org.id).execute();
}

async function createTestEngine(options?: { grantPolicies?: boolean; name?: string; enabled?: boolean }) {
	const app = await seedApp(seed.org.id);
	const envType = await seedEnvType(seed.org.id, app.id);
	const engine = await DynamicSecretService.createEngine({
		org_id: seed.org.id,
		engine_type: "postgres",
		name: options?.name ?? "primary",
		config: engineConfig(ENGINE_PASSWORD),
		enabled: options?.enabled ?? true,
	});
	// Deny-by-default: the test actor gets allow policies on this engine only.
	if (options?.grantPolicies !== false) {
		await allowActions(engine.id);
	}
	return { app, envType, engine };
}

async function createRotationPolicy(
	cron = "0 2 * * *",
	options?: { variableKey?: string; enabled?: boolean },
) {
	const { publicKey, privateKey } = generateKeyPair();
	const app = await seedApp(seed.org.id, { isManagedSecret: true, publicKey, privateKey });
	const envType = await seedEnvType(seed.org.id, app.id);
	const policy = await RotationService.createPolicy({
		org_id: seed.org.id,
		app_id: app.id,
		env_type_id: envType.id,
		variable_key: options?.variableKey ?? "DB_PASSWORD",
		engine_type: "postgres",
		schedule_cron: cron,
		dual_window_minutes: 60,
		enabled: options?.enabled ?? true,
		connection_config: {
			host: "db.internal",
			database: "app",
			admin_user: "admin",
			admin_password: ADMIN_PASSWORD,
		},
	});
	// Deny-by-default: manual rotation needs a policy on this policy id.
	await allowActions(policy.id, ["rotate"]);
	return { app, envType, policy };
}

function denialReason(row: { details: unknown }) {
	return (JSON.parse(String(row.details)) as { reason?: string }).reason;
}

describe("agent vault: vault policy matching stays local", () => {
	test("vault policy matches one resource and deny stays local", async () => {
		const subject = seed.masterUser.id;

		// A concrete subject, action, and resource allow.
		await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject,
			action: "issue",
			resource: "engine-a",
			created_by: subject,
		});
		expect(
			await VaultPolicyService.isAllowed({ org_id: seed.org.id, subject, action: "issue", resource: "engine-a" }),
		).toBe(true);
		expect(
			await VaultPolicyService.assertAllowed({ org_id: seed.org.id, subject, action: "issue", resource: "engine-a" }),
		).toBeUndefined();

		// A different resource does not.
		expect(
			await VaultPolicyService.isAllowed({ org_id: seed.org.id, subject, action: "issue", resource: "engine-b" }),
		).toBe(false);
		expect(
			await VaultPolicyService.isAllowed({ org_id: seed.org.id, subject, action: "use", resource: "engine-a" }),
		).toBe(false);

		// An explicit deny on one resource denies that resource only.
		await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject,
			action: "issue",
			resource: "engine-b",
			effect: "deny",
			created_by: subject,
		});
		expect(
			await VaultPolicyService.isAllowed({ org_id: seed.org.id, subject, action: "issue", resource: "engine-b" }),
		).toBe(false);
		expect(
			await VaultPolicyService.isAllowed({ org_id: seed.org.id, subject, action: "issue", resource: "engine-a" }),
		).toBe(true);

		let denied: unknown;
		try {
			await VaultPolicyService.assertAllowed({ org_id: seed.org.id, subject, action: "issue", resource: "engine-b" });
		} catch (error) {
			denied = error;
		}
		expect((denied as { statusCode?: number; code?: string })?.statusCode).toBe(403);
		expect((denied as { code?: string })?.code).toBe("POLICY_DENIED");
		// The error string never carries credential material.
		expect(String((denied as Error)?.message ?? "")).not.toContain(ENGINE_PASSWORD);
		expect(String((denied as Error)?.message ?? "")).not.toContain(LEASE_PASSWORD);

		// The denial is audited as explicit_deny, and the allow on engine-a
		// writes no denial at all.
		const denials = (await auditRows()).filter(row => row.action === "dynamic_secret_access_denied");
		expect(denials.map(denialReason)).toEqual(["explicit_deny"]);
		expect(JSON.stringify(denials)).not.toContain(ENGINE_PASSWORD);

		// A deny on one resource stays local to it: the untouched resource
		// keeps working end to end, and the deny row is never widened.
		const db = await getDB();
		const denyRows = await db
			.selectFrom("vault_access_policies")
			.selectAll()
			.where("org_id", "=", seed.org.id)
			.where("effect", "=", "deny")
			.execute();
		expect(denyRows).toHaveLength(1);
		expect(denyRows[0]?.resource).toBe("engine-b");
	});

	test("a stored wildcard row allows nothing", async () => {
		const subject = seed.masterUser.id;
		const db = await getDB();

		// Rows planted before the rule existed: a stored "*" in any of the
		// three fields matches no call. This test asserts that a "*" allows
		// nothing; it never asserts that a "*" matches anything.
		await db
			.insertInto("vault_access_policies")
			.values([
				{
					id: crypto.randomUUID(),
					org_id: seed.org.id,
					subject: "*",
					action: "issue",
					resource: "engine-c",
					effect: "allow",
					created_at: new Date(),
					updated_at: new Date(),
				},
				{
					id: crypto.randomUUID(),
					org_id: seed.org.id,
					subject,
					action: "issue",
					resource: "*",
					effect: "allow",
					created_at: new Date(),
					updated_at: new Date(),
				},
			])
			.execute();

		expect(
			await VaultPolicyService.isAllowed({ org_id: seed.org.id, subject, action: "issue", resource: "engine-c" }),
		).toBe(false);

		let denied: unknown;
		try {
			await VaultPolicyService.assertAllowed({ org_id: seed.org.id, subject, action: "issue", resource: "engine-c" });
		} catch (error) {
			denied = error;
		}
		expect((denied as { code?: string })?.code).toBe("POLICY_DENIED");

		// The wildcard rows are inert rows, not wider ones: nothing was
		// allowed anywhere.
		const denials = (await auditRows()).filter(row => row.action === "dynamic_secret_access_denied");
		expect(denials.map(denialReason)).toEqual(["no_matching_policy"]);
	});

	test("policy rows are created, listed and deleted, and bad rows are refused", async () => {
		const subject = seed.masterUser.id;

		// Missing fields and unknown actions are refused before any row.
		await expect(
			VaultPolicyService.createPolicy({ org_id: seed.org.id, subject: "", action: "issue", resource: "engine-a" }),
		).rejects.toMatchObject({ statusCode: 422 });
		await expect(
			VaultPolicyService.createPolicy({ org_id: seed.org.id, subject, action: "issue", resource: "" }),
		).rejects.toMatchObject({ statusCode: 422 });
		await expect(
			VaultPolicyService.createPolicy({
				org_id: seed.org.id,
				subject,
				action: "launch" as unknown as VaultPolicyAction,
				resource: "engine-a",
			}),
		).rejects.toMatchObject({ statusCode: 422 });
		await expect(
			VaultPolicyService.createPolicy({ org_id: seed.org.id, subject: "*", action: "issue", resource: "engine-a" }),
		).rejects.toMatchObject({ statusCode: 422 });
		await expect(
			VaultPolicyService.createPolicy({ org_id: seed.org.id, subject, action: "issue", resource: "*" }),
		).rejects.toMatchObject({ statusCode: 422 });

		// An unknown action is refused on the evaluation path too.
		await expect(
			VaultPolicyService.isAllowed({
				org_id: seed.org.id,
				subject,
				action: "launch" as unknown as VaultPolicyAction,
				resource: "engine-a",
			}),
		).rejects.toMatchObject({ statusCode: 422 });
		await expect(
			VaultPolicyService.assertAllowed({
				org_id: seed.org.id,
				subject,
				action: "launch" as unknown as VaultPolicyAction,
				resource: "engine-a",
			}),
		).rejects.toMatchObject({ statusCode: 422 });

		// A created row is listed for its org only.
		const row = await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject,
			action: "inject",
			resource: "engine-a",
			created_by: subject,
		});
		const listed = await VaultPolicyService.listPolicies(seed.org.id);
		expect(listed.map(policy => policy.id)).toContain(row.id);
		expect(JSON.stringify(listed)).not.toContain(ENGINE_PASSWORD);
		expect(await VaultPolicyService.listPolicies(crypto.randomUUID())).toHaveLength(0);

		// Deleting from another org keeps the row; deleting from this one drops it.
		await VaultPolicyService.deletePolicy(row.id, crypto.randomUUID());
		expect((await VaultPolicyService.listPolicies(seed.org.id)).map(policy => policy.id)).toContain(row.id);
		expect(await VaultPolicyService.deletePolicy(row.id, seed.org.id)).toMatchObject({ id: row.id });
		expect((await VaultPolicyService.listPolicies(seed.org.id)).map(policy => policy.id)).not.toContain(row.id);

		// The created_by column stays optional.
		const anonymous = await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject,
			action: "inject",
			resource: "engine-a",
		});
		expect(anonymous.created_by).toBeNull();
	});

	test("a denial with a non-user subject is still a clean 403 with no credential", async () => {
		const { engine } = await createTestEngine({ grantPolicies: false });

		// The subject is not a user id, so the denial audit row cannot be
		// written. The deny stays a clean 403 and nothing leaks into the log.
		let denied: unknown;
		try {
			await VaultPolicyService.assertAllowed({
				org_id: seed.org.id,
				subject: "svc-ghost",
				action: "issue",
				resource: engine.id,
			});
		} catch (error) {
			denied = error;
		}
		expect((denied as { statusCode?: number; code?: string })?.statusCode).toBe(403);
		expect((denied as { code?: string })?.code).toBe("POLICY_DENIED");
		expect(String((denied as Error)?.message ?? "")).not.toContain(ENGINE_PASSWORD);

		// The service call is refused before any credential exists.
		expect(seenGenerate).toBeNull();
		const rows = await auditRows();
		expect(JSON.stringify(rows)).not.toContain(ENGINE_PASSWORD);
		expect(JSON.stringify(rows)).not.toContain(LEASE_PASSWORD);
	});
});

describe("agent vault: lease issue, use and revoke", () => {
	test("issue use and revoke leave no credential in the audit", async () => {
		const { app, envType, engine } = await createTestEngine();

		// A TTL of 900 seconds is accepted and the credential leaves once.
		const lease = await DynamicSecretService.createLease({
			engine_id: engine.id,
			app_id: app.id,
			env_type_id: envType.id,
			variable_key: "DATABASE_URL",
			ttl_seconds: 900,
			org_id: seed.org.id,
			subject: seed.masterUser.id,
		});
		const ttl = (new Date(lease.expires_at).getTime() - Date.now()) / 1000;
		expect(Math.round(ttl)).toBe(900);
		expect(900).toBe(DEFAULT_TTL_SECONDS);
		expect(lease.credential_data).toMatchObject({ password: LEASE_PASSWORD });

		// Use: a lease read never shows the credential again.
		const read = await DynamicSecretService.getLease(lease.id, seed.org.id, seed.masterUser.id);
		expect(read.credential_data).toEqual({});
		expect(JSON.stringify(read)).not.toContain(LEASE_PASSWORD);

		// Revoke: the database credential is dropped.
		await DynamicSecretService.revokeLease(lease.id, seed.org.id, seed.masterUser.id);
		expect(seenRevoke?.credential).toMatchObject({ password: LEASE_PASSWORD });

		// The next use is refused, with no password in the error string.
		let refused: unknown;
		try {
			await DynamicSecretService.getLease(lease.id, seed.org.id, seed.masterUser.id);
		} catch (error) {
			refused = error;
		}
		expect(refused).toBeDefined();
		expect(String((refused as Error)?.message ?? "")).not.toContain(LEASE_PASSWORD);
		expect(String((refused as Error)?.message ?? "")).not.toContain(ENGINE_PASSWORD);

		// One audit row per step, and no row holds a credential.
		const rows = await auditRows();
		const actions = rows.map(row => row.action);
		expect(actions.filter(action => action === "dynamic_secret_lease_created")).toHaveLength(1);
		expect(actions.filter(action => action === "dynamic_secret_lease_used")).toHaveLength(1);
		expect(actions.filter(action => action === "dynamic_secret_lease_revoked")).toHaveLength(1);
		const dumped = JSON.stringify(rows);
		expect(dumped).not.toContain(LEASE_PASSWORD);
		expect(dumped).not.toContain(ENGINE_PASSWORD);
	});

	test("a use after revoke is refused", async () => {
		const { app, envType, engine } = await createTestEngine();
		const lease = await DynamicSecretService.createLease({
			engine_id: engine.id,
			app_id: app.id,
			env_type_id: envType.id,
			variable_key: "DATABASE_URL",
			org_id: seed.org.id,
			subject: seed.masterUser.id,
		});
		await DynamicSecretService.revokeLease(lease.id, seed.org.id, seed.masterUser.id);

		// Regression (DEV-192): a revoked lease is dead. Reading it again is
		// refused instead of returned, and the refusal writes no use audit.
		await expect(
			DynamicSecretService.getLease(lease.id, seed.org.id, seed.masterUser.id),
		).rejects.toMatchObject({ statusCode: 409, code: "LEASE_REVOKED" });

		// Revoking it twice is refused as well.
		await expect(
			DynamicSecretService.revokeLease(lease.id, seed.org.id, seed.masterUser.id),
		).rejects.toMatchObject({ statusCode: 409 });

		const rows = await auditRows();
		expect(rows.filter(row => row.action === "dynamic_secret_lease_used")).toHaveLength(0);
		expect(JSON.stringify(rows)).not.toContain(LEASE_PASSWORD);
	});

	test("engine create and update refuse bad input and never show the admin password", async () => {
		const { engine } = await createTestEngine({ name: "primary" });

		// An unknown engine type and a duplicate name are refused.
		await expect(
			DynamicSecretService.createEngine({
				org_id: seed.org.id,
				engine_type: "oracle",
				name: "other",
				config: engineConfig(ENGINE_PASSWORD),
			}),
		).rejects.toMatchObject({ statusCode: 422 });
		await expect(
			DynamicSecretService.createEngine({
				org_id: seed.org.id,
				engine_type: "postgres",
				name: "primary",
				config: engineConfig(ENGINE_PASSWORD),
			}),
		).rejects.toMatchObject({ statusCode: 409 });

		// Reads redact the admin password out of the config.
		const fetched = await DynamicSecretService.getEngine(engine.id, seed.org.id);
		expect(JSON.stringify(fetched)).not.toContain(ENGINE_PASSWORD);
		const all = await DynamicSecretService.getAllEngines(seed.org.id);
		expect(all.map(row => row.id)).toContain(engine.id);
		expect(JSON.stringify(all)).not.toContain(ENGINE_PASSWORD);

		// Updates refuse a duplicate name and a bad config, and a name-only
		// update leaves the stored config unchanged.
		await expect(
			DynamicSecretService.updateEngine({
				id: engine.id,
				org_id: seed.org.id,
				name: "primary",
				config: engineConfig(ENGINE_PASSWORD),
				enabled: false,
			}),
		).resolves.toMatchObject({ enabled: false });
		const renamed = await DynamicSecretService.createEngine({
			org_id: seed.org.id,
			engine_type: "postgres",
			name: "secondary",
			config: engineConfig(ENGINE_PASSWORD),
		});
		await expect(
			DynamicSecretService.updateEngine({ id: engine.id, org_id: seed.org.id, name: "secondary" }),
		).rejects.toMatchObject({ statusCode: 409 });
		await expect(
			DynamicSecretService.updateEngine({ id: renamed.id, org_id: seed.org.id, config: {} }),
		).rejects.toThrow();
		const renamedBack = await DynamicSecretService.updateEngine({ id: engine.id, org_id: seed.org.id, name: "primary" });
		expect(renamedBack.name).toBe("primary");
		expect(JSON.stringify(renamedBack)).not.toContain(ENGINE_PASSWORD);
	});

	test("lease edges refuse a disabled engine, a bad TTL, and an active lease delete", async () => {
		const { app, envType, engine } = await createTestEngine();

		// A TTL of 0 or below is refused and no credential is minted.
		for (const ttl_seconds of [0, -1]) {
			await expect(
				DynamicSecretService.createLease({
					engine_id: engine.id,
					app_id: app.id,
					env_type_id: envType.id,
					variable_key: "DATABASE_URL",
					ttl_seconds,
					org_id: seed.org.id,
					subject: seed.masterUser.id,
				}),
			).rejects.toMatchObject({ code: "TTL_INVALID" });
		}
		expect(seenGenerate).toBeNull();

		// A disabled engine issues nothing.
		await DynamicSecretService.updateEngine({ id: engine.id, org_id: seed.org.id, enabled: false });
		let disabledError: unknown;
		try {
			await DynamicSecretService.createLease({
				engine_id: engine.id,
				app_id: app.id,
				env_type_id: envType.id,
				variable_key: "DATABASE_URL",
				org_id: seed.org.id,
				subject: seed.masterUser.id,
			});
		} catch (error) {
			disabledError = error;
		}
		expect((disabledError as { statusCode?: number })?.statusCode).toBe(422);
		expect(String((disabledError as Error)?.message ?? "")).not.toContain(ENGINE_PASSWORD);
		expect(seenGenerate).toBeNull();

		// Re-enable and lease: an engine with an active lease cannot be deleted.
		await DynamicSecretService.updateEngine({ id: engine.id, org_id: seed.org.id, enabled: true });
		const lease = await DynamicSecretService.createLease({
			engine_id: engine.id,
			app_id: app.id,
			env_type_id: envType.id,
			variable_key: "DATABASE_URL",
			org_id: seed.org.id,
			subject: seed.masterUser.id,
		});
		await expect(DynamicSecretService.deleteEngine(engine.id, seed.org.id)).rejects.toMatchObject({
			statusCode: 409,
		});

		// The lease list keeps credential_data empty.
		const listed = await DynamicSecretService.getLeasesByEngine(engine.id, seed.org.id, seed.masterUser.id);
		expect(listed.map(row => row.id)).toContain(lease.id);
		for (const row of listed) {
			expect(row.credential_data).toEqual({});
		}

		// After the revoke the engine is gone, and so is the lease row read.
		await DynamicSecretService.revokeLease(lease.id, seed.org.id, seed.masterUser.id);
		await DynamicSecretService.deleteEngine(engine.id, seed.org.id);
		await expect(DynamicSecretService.deleteEngine(engine.id, seed.org.id)).rejects.toMatchObject({
			statusCode: 404,
		});
		expect(seenRevoke?.credential).toMatchObject({ password: LEASE_PASSWORD });
	});

	test("a legacy plaintext lease credential is sealed and never read back", async () => {
		const { app, envType, engine } = await createTestEngine();
		const lease = await DynamicSecretService.createLease({
			engine_id: engine.id,
			app_id: app.id,
			env_type_id: envType.id,
			variable_key: "DATABASE_URL",
			org_id: seed.org.id,
			subject: seed.masterUser.id,
		});

		const db = await getDB();
		const plain = { username: "legacy", password: LEASE_PASSWORD };
		// The json column holds a plain JSON string: the stored shape from
		// before the envelope rule.
		const legacyValue = JSON.stringify(JSON.stringify(plain)) as unknown as never;

		// A row stored before the envelope rule: the read upgrades it and
		// still hands out no credential.
		await db
			.updateTable("dynamic_secret_leases")
			.set({ credential_data: legacyValue })
			.where("id", "=", lease.id)
			.execute();
		const read = await DynamicSecretService.getLease(lease.id, seed.org.id, seed.masterUser.id);
		expect(read.credential_data).toEqual({});
		const stored = await db
			.selectFrom("dynamic_secret_leases")
			.selectAll()
			.where("id", "=", lease.id)
			.executeTakeFirstOrThrow();
		expect(JSON.stringify(stored)).not.toContain(LEASE_PASSWORD);

		// A stored value that is not even JSON is sealed the same way.
		await db
			.updateTable("dynamic_secret_leases")
			.set({ credential_data: JSON.stringify("not-json") as unknown as never })
			.where("id", "=", lease.id)
			.execute();
		const readAgain = await DynamicSecretService.getLease(lease.id, seed.org.id, seed.masterUser.id);
		expect(readAgain.credential_data).toEqual({});

		// The revoke path opens the legacy credential and drops it at the
		// engine without printing it.
		await db
			.updateTable("dynamic_secret_leases")
			.set({ credential_data: legacyValue })
			.where("id", "=", lease.id)
			.execute();
		await DynamicSecretService.revokeLease(lease.id, seed.org.id, seed.masterUser.id);
		expect(seenRevoke?.credential).toMatchObject({ password: LEASE_PASSWORD });
		expect(JSON.stringify(await auditRows())).not.toContain(LEASE_PASSWORD);
		void app;
		void envType;
	});
});

describe("agent vault: scheduled rotation versions", () => {
	test("rotation mints one version and skips a null schedule", async () => {
		const { policy } = await createRotationPolicy();
		const db = await getDB();

		// A due policy runs on its own and mints exactly one version.
		await db
			.updateTable("rotation_policies")
			.set({ next_rotation_at: new Date(Date.now() - 60_000) })
			.where("id", "=", policy.id as string)
			.execute();
		const run = await RotationSchedulerWorker.runOnce();
		expect(run.rotated.some(row => row.policy_id === policy.id)).toBe(true);

		const versions = await RotationService.getVersions(policy.id as string, seed.org.id);
		expect(versions).toHaveLength(1);
		expect(versions[0]).toMatchObject({ version: 1, actor: "scheduler", status: "active" });
		// The list shows no value, only metadata.
		expect(Object.keys(versions[0]!).sort()).toEqual(["actor", "created_at", "status", "version"]);
		expect(JSON.stringify(versions)).not.toContain(ROTATED_CREDENTIAL);
		expect(JSON.stringify(versions)).not.toContain(ADMIN_PASSWORD);
		expect(seenRotationConfig?.connectionConfig).toMatchObject({ admin_password: ADMIN_PASSWORD });

		// A null next_rotation_at is not due and mints nothing: no version,
		// no driver call.
		await db
			.updateTable("rotation_policies")
			.set({ next_rotation_at: null })
			.where("id", "=", policy.id as string)
			.execute();
		const after = await RotationSchedulerWorker.runOnce();
		expect(after.rotated.some(row => row.policy_id === policy.id)).toBe(false);
		expect(await RotationService.getVersions(policy.id as string, seed.org.id)).toHaveLength(1);
		expect(rotationGenerateCalls).toBe(1);
		expect(JSON.stringify(await auditRows())).not.toContain(ROTATED_CREDENTIAL);
	});

	test("rotation policy crud keeps the connection config out of every response", async () => {
		const { app, envType, policy } = await createRotationPolicy();

		// One policy per variable in an environment.
		await expect(
			RotationService.createPolicy({
				org_id: seed.org.id,
				app_id: app.id,
				env_type_id: envType.id,
				variable_key: "DB_PASSWORD",
				engine_type: "postgres",
				schedule_cron: "0 2 * * *",
				dual_window_minutes: 60,
				enabled: true,
				connection_config: { host: "db.internal", admin_password: ADMIN_PASSWORD },
			}),
		).rejects.toMatchObject({ statusCode: 409 });

		// Filters, reads, and state queries never expose the connection config.
		const filtered = await RotationService.getPolicies(seed.org.id, {
			app_id: app.id,
			env_type_id: envType.id,
			enabled: true,
		});
		expect(filtered.map(row => row.id)).toContain(policy.id);
		expect(JSON.stringify(filtered)).not.toContain(ADMIN_PASSWORD);
		expect(await RotationService.getPolicies(seed.org.id, { enabled: false })).toHaveLength(0);
		expect(await RotationService.getPolicies(seed.org.id, { app_id: crypto.randomUUID() })).toHaveLength(0);

		const fetched = await RotationService.getPolicyById(policy.id as string, seed.org.id);
		expect(fetched).not.toHaveProperty("connection_config_encrypted");
		expect(JSON.stringify(fetched)).not.toContain(ADMIN_PASSWORD);
		expect(await RotationService.getRotationStates(policy.id as string, seed.org.id)).toEqual([]);
		expect(await RotationService.getActiveRotationState(policy.id as string)).toBeUndefined();

		// Updates cover the scalar fields and a new sealed connection config.
		const updated = await RotationService.updatePolicy(policy.id as string, seed.org.id, {
			schedule_cron: "0 3 * * *",
			dual_window_minutes: 30,
			enabled: false,
			connection_config: { host: "db.internal", admin_password: ADMIN_PASSWORD },
		});
		expect(updated).toMatchObject({ dual_window_minutes: 30, enabled: false });
		expect(JSON.stringify(updated)).not.toContain(ADMIN_PASSWORD);
		const stored = await (await getDB())
			.selectFrom("rotation_policies")
			.selectAll()
			.where("id", "=", policy.id as string)
			.executeTakeFirstOrThrow();
		expect(JSON.stringify(stored)).not.toContain(ADMIN_PASSWORD);

		// Deleting drops the policy; the next read is a 404.
		await RotationService.deletePolicy(policy.id as string, seed.org.id);
		await expect(RotationService.getPolicyById(policy.id as string, seed.org.id)).rejects.toMatchObject({
			statusCode: 404,
		});
	});

	test("rotation refuses a disabled policy and a missing envelope", async () => {
		const { policy } = await createRotationPolicy();
		const db = await getDB();

		// A disabled policy never runs.
		await db.updateTable("rotation_policies").set({ enabled: false }).where("id", "=", policy.id as string).execute();
		await expect(
			RotationService.rotatePolicy(policy.id as string, seed.org.id, seed.masterUser.id),
		).rejects.toMatchObject({ statusCode: 409 });
		expect(rotationGenerateCalls).toBe(0);

		// A missing or plaintext connection config never dials: the policy
		// refuses to connect rather than fall back to an unreadable config.
		await db.updateTable("rotation_policies").set({ enabled: true }).where("id", "=", policy.id as string).execute();
		for (const connection_config_encrypted of ["", JSON.stringify({ host: "db.internal", admin_password: ADMIN_PASSWORD })]) {
			await db
				.updateTable("rotation_policies")
				.set({ connection_config_encrypted: connection_config_encrypted as unknown as never })
				.where("id", "=", policy.id as string)
				.execute();
			let error: unknown;
			try {
				await RotationService.rotatePolicy(policy.id as string, seed.org.id, seed.masterUser.id);
			} catch (err) {
				error = err;
			}
			expect((error as { code?: string })?.code).toBe("CREDENTIAL_ENVELOPE_INVALID");
			expect(String((error as Error)?.message ?? "")).not.toContain(ADMIN_PASSWORD);
		}
		expect(rotationGenerateCalls).toBe(0);

		// Manual rotation is deny-by-default as well: a subject without a
		// rotate policy never reaches the engine.
		const other = { id: crypto.randomUUID() };
		await expect(RotationService.rotatePolicy(policy.id as string, seed.org.id, other.id)).rejects.toMatchObject({
			statusCode: 403,
			code: "POLICY_DENIED",
		});
		expect(rotationGenerateCalls).toBe(0);
	});

	test("a malformed cron falls back to a valid next run time", async () => {
		// A pattern that is not five fields, and one whose field never
		// parses, both fall back to a valid date 24 hours out.
		for (const schedule_cron of ["not a cron", "61 * * * *"]) {
			const { policy } = await createRotationPolicy(schedule_cron, {
				variableKey: `BAD_${crypto.randomUUID().slice(0, 8)}`,
			});
			const next = new Date(policy.next_rotation_at);
			expect(Number.isNaN(next.getTime())).toBe(false);
			expect(Math.abs(next.getTime() - Date.now() - 24 * 60 * 60 * 1000)).toBeLessThan(60_000);
		}

		// Ranges and steps parse into a bounded minute window.
		const { policy } = await createRotationPolicy("10-30/5 * * * *", {
			variableKey: `STEP_${crypto.randomUUID().slice(0, 8)}`,
		});
		const next = new Date(policy.next_rotation_at);
		expect(Number.isNaN(next.getTime())).toBe(false);
		expect(next.getMinutes()).toBeGreaterThanOrEqual(10);
		expect(next.getMinutes()).toBeLessThanOrEqual(30);
		expect(next.getMinutes() % 5).toBe(0);
	});

	test("the dual window revokes the old credential and flips its version", async () => {
		const { policy } = await createRotationPolicy();
		const db = await getDB();

		await db
			.updateTable("rotation_policies")
			.set({ next_rotation_at: new Date(Date.now() - 60_000) })
			.where("id", "=", policy.id as string)
			.execute();
		await RotationSchedulerWorker.runOnce();
		// A second rotation starts the dual window for the first credential.
		await db
			.updateTable("rotation_policies")
			.set({ next_rotation_at: new Date(Date.now() - 1_000) })
			.where("id", "=", policy.id as string)
			.execute();
		await RotationSchedulerWorker.runOnce();

		// Close the dual window: the old credential is dropped and the version
		// it belongs to is revoked with it.
		await db
			.updateTable("rotation_state")
			.set({ old_credential_expires_at: new Date(Date.now() - 1_000) })
			.where("rotation_policy_id", "=", policy.id as string)
			.execute();
		const settled = await RotationService.revokeExpiredCredentials(seed.org.id);
		const revoked = settled.map(
			entry => (entry as PromiseFulfilledResult<{ state_id: string; revoked: boolean }>).value,
		);
		expect(revoked.filter(entry => entry?.revoked !== true)).toEqual([]);
		expect(seenRotationRevokes).toContain(ROTATED_CREDENTIAL);

		const versions = await RotationService.getVersions(policy.id as string, seed.org.id);
		expect(versions).toHaveLength(2);
		expect(versions.find(row => row.version === 1)?.status).toBe("revoked");
		expect(versions.find(row => row.version === 2)?.status).toBe("active");
		const states = await RotationService.getRotationStates(policy.id as string, seed.org.id);
		expect(JSON.stringify(states)).not.toContain(ROTATED_CREDENTIAL);
		expect(JSON.stringify(states)).not.toContain(ADMIN_PASSWORD);
		expect(JSON.stringify(await auditRows())).not.toContain(ROTATED_CREDENTIAL);
	});
});
