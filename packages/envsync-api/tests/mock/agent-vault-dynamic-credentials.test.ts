import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import crypto from "node:crypto";

import { isCredentialEnvelope } from "envsync-enterprise/services/credential-envelope.ts";
import { PostgresEngine } from "envsync-enterprise/services/dynamic-secret-engines/postgres.ts";
import { DynamicLeaseExpiryWorker } from "envsync-enterprise/services/dynamic-lease-expiry.worker.ts";
import {
	DynamicSecretService,
	DEFAULT_TTL_SECONDS,
	MAX_TTL_SECONDS,
} from "envsync-enterprise/services/dynamic_secret.service.ts";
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
import { invalidateCache } from "@/helpers/cache";
import { CacheKeys } from "@/helpers/cache-keys";

import { cleanupDB, getDB, seedApp, seedEnvType, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";

const ENGINE_PASSWORD = "dev157-superuser-password-plaintext";
const LEASE_PASSWORD = "dev157-lease-password-plaintext";
const ROTATED_CREDENTIAL = "dev157-rotated-credential-plaintext";
const ADMIN_PASSWORD = "dev157-rotation-admin-password";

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

	PostgresEngine.prototype.generateCredentials = async function (config) {
		seenGenerate = config;
		return {
			username: "envsync_lease_user",
			password: LEASE_PASSWORD,
			host: "db.internal",
			port: 5432,
			database: "app",
			connection_string: `postgresql://envsync_lease_user:${LEASE_PASSWORD}@db.internal:5432/app`,
		};
	};
	PostgresEngine.prototype.revokeCredentials = async function (config, credential) {
		seenRevoke = { config, credential: credential as Record<string, unknown> };
	};
	rotationEngine.validateConfig = () => {};
	rotationEngine.generateCredential = async config => {
		seenRotationConfig = config;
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

async function createTestEngine(options?: { grantPolicies?: boolean; name?: string }) {
	const app = await seedApp(seed.org.id);
	const envType = await seedEnvType(seed.org.id, app.id);
	const engine = await DynamicSecretService.createEngine({
		org_id: seed.org.id,
		engine_type: "postgres",
		name: options?.name ?? "primary",
		config: engineConfig(ENGINE_PASSWORD),
	});
	// Deny-by-default: the test actor gets allow policies on this engine only.
	if (options?.grantPolicies !== false) {
		await allowActions(engine.id);
	}
	return { app, envType, engine };
}

async function createTestLease(overrides?: { ttl_seconds?: number }) {
	const { app, envType, engine } = await createTestEngine();
	const lease = await DynamicSecretService.createLease({
		engine_id: engine.id,
		app_id: app.id,
		env_type_id: envType.id,
		variable_key: "DATABASE_URL",
		ttl_seconds: overrides?.ttl_seconds,
		org_id: seed.org.id,
		subject: seed.masterUser.id,
	});
	return { app, envType, engine, lease };
}

describe("agent vault: dynamic credential issue", () => {
	test("issues a lease with the default 15 minute TTL and returns the credential only once", async () => {
		const { engine, lease } = await createTestLease();

		const ttl = (new Date(lease.expires_at).getTime() - Date.now()) / 1000;
		expect(Math.round(ttl)).toBe(DEFAULT_TTL_SECONDS);
		expect(DEFAULT_TTL_SECONDS).toBe(900);

		// The generated credential leaves the API exactly once.
		expect(lease.credential_data).toMatchObject({ password: LEASE_PASSWORD });
		expect(seenGenerate).toMatchObject({ superuser: { username: "dynroot", password: ENGINE_PASSWORD } });

		// Engine admin credentials are sealed in miniKMS only.
		const db = await getDB();
		const storedEngine = await db
			.selectFrom("dynamic_secret_engines")
			.selectAll()
			.where("id", "=", engine.id)
			.executeTakeFirstOrThrow();
		expect(JSON.stringify(storedEngine.config)).not.toContain(ENGINE_PASSWORD);

		const fetched = await DynamicSecretService.getLease(lease.id, seed.org.id, seed.masterUser.id);
		expect(JSON.stringify(fetched.credential_data)).not.toContain(LEASE_PASSWORD);
	});

	test("rejects a TTL above the policy maximum instead of clamping it", async () => {
		const { app, envType, engine } = await createTestEngine();
		expect(MAX_TTL_SECONDS).toBe(3600);

		let error: unknown;
		try {
			await DynamicSecretService.createLease({
				engine_id: engine.id,
				app_id: app.id,
				env_type_id: envType.id,
				variable_key: "DATABASE_URL",
				ttl_seconds: MAX_TTL_SECONDS + 1,
				org_id: seed.org.id,
				subject: seed.masterUser.id,
			});
		} catch (err) {
			error = err;
		}
		expect(error).toBeDefined();
		expect((error as { code?: string }).code).toBe("TTL_ABOVE_MAX");
		expect(seenGenerate).toBeNull();
	});

	test("deny by default: no policy is 403, one allow policy lets the call through", async () => {
		const { app, envType, engine } = await createTestEngine({ grantPolicies: false });

		let denied: unknown;
		try {
			await DynamicSecretService.createLease({
				engine_id: engine.id,
				app_id: app.id,
				env_type_id: envType.id,
				variable_key: "DATABASE_URL",
				org_id: seed.org.id,
				subject: seed.masterUser.id,
			});
		} catch (err) {
			denied = err;
		}
		expect((denied as { statusCode?: number; code?: string })?.statusCode).toBe(403);
		expect((denied as { code?: string })?.code).toBe("POLICY_DENIED");

		// A policy on one resource does not allow another resource.
		await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject: seed.masterUser.id,
			action: "issue",
			resource: crypto.randomUUID(),
		});
		await expect(
			DynamicSecretService.createLease({
				engine_id: engine.id,
				app_id: app.id,
				env_type_id: envType.id,
				variable_key: "DATABASE_URL",
				org_id: seed.org.id,
				subject: seed.masterUser.id,
			}),
		).rejects.toMatchObject({ code: "POLICY_DENIED" });

		await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject: seed.masterUser.id,
			action: "issue",
			resource: engine.id,
		});
		const lease = await DynamicSecretService.createLease({
			engine_id: engine.id,
			app_id: app.id,
			env_type_id: envType.id,
			variable_key: "DATABASE_URL",
			org_id: seed.org.id,
			subject: seed.masterUser.id,
		});
		expect(lease.id).toBeTruthy();
	});

	test("issue, use and revoke each write one audit row and no row holds a credential", async () => {
		const { lease } = await createTestLease();
		await DynamicSecretService.getLease(lease.id, seed.org.id, seed.masterUser.id);
		await DynamicSecretService.revokeLease(lease.id, seed.org.id, seed.masterUser.id);

		const rows = await auditRows();
		const actions = rows.map(row => row.action);
		expect(actions.filter(action => action === "dynamic_secret_lease_created")).toHaveLength(1);
		expect(actions.filter(action => action === "dynamic_secret_lease_used")).toHaveLength(1);
		expect(actions.filter(action => action === "dynamic_secret_lease_revoked")).toHaveLength(1);

		// A value scan over the audit rows finds no credential.
		const dumped = JSON.stringify(rows);
		expect(dumped).not.toContain(LEASE_PASSWORD);
		expect(dumped).not.toContain(ENGINE_PASSWORD);

		// A denied call is audited with a reason and no value.
		const other = await seedUser(seed.org.id, seed.roles.developer.id);
		await expect(
			DynamicSecretService.getLease(lease.id, seed.org.id, other.id),
		).rejects.toMatchObject({ code: "POLICY_DENIED" });
		const denials = (await auditRows()).filter(row => row.action === "dynamic_secret_access_denied");
		expect(denials.length).toBeGreaterThanOrEqual(1);
		expect(JSON.stringify(denials)).not.toContain(LEASE_PASSWORD);
	});

	test("refuses to attach a lease to another organization's application", async () => {
		const { engine } = await createTestEngine();
		const other = await seedOrg({ orgSlug: `other-${crypto.randomUUID().slice(0, 8)}` });
		const app = await seedApp(other.org.id);
		const envType = await seedEnvType(other.org.id, app.id);
		seenGenerate = null;

		await expect(
			DynamicSecretService.createLease({
				engine_id: engine.id,
				app_id: app.id,
				env_type_id: envType.id,
				variable_key: "DATABASE_URL",
				org_id: seed.org.id,
				subject: seed.masterUser.id,
			}),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
		expect(seenGenerate).toBeNull();
		const leases = await (await getDB()).selectFrom("dynamic_secret_leases").select("id").execute();
		expect(leases).toHaveLength(0);
	});

	test("refuses to attach a lease to an environment from another application", async () => {
		const { app, engine } = await createTestEngine();
		const otherApp = await seedApp(seed.org.id);
		const otherEnv = await seedEnvType(seed.org.id, otherApp.id);
		seenGenerate = null;

		await expect(
			DynamicSecretService.createLease({
				engine_id: engine.id,
				app_id: app.id,
				env_type_id: otherEnv.id,
				variable_key: "DATABASE_URL",
				org_id: seed.org.id,
				subject: seed.masterUser.id,
			}),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
		expect(seenGenerate).toBeNull();
		const leases = await (await getDB()).selectFrom("dynamic_secret_leases").select("id").execute();
		expect(leases).toHaveLength(0);
	});
});

describe("agent vault: lease expiry and revocation", () => {
	test("the expiry worker drops the database credential with no cleanup call", async () => {
		const { lease } = await createTestLease();
		const db = await getDB();
		const expiresAt = new Date(Date.now() - 1_000);
		await db
			.updateTable("dynamic_secret_leases")
			.set({ expires_at: expiresAt })
			.where("id", "=", lease.id)
			.execute();
		seenRevoke = null;

		const result = await DynamicLeaseExpiryWorker.runOnce();
		expect(result.cleaned).toBe(1);

		// The database user behind the lease was dropped by the worker.
		expect(seenRevoke?.credential).toMatchObject({ password: LEASE_PASSWORD });
		const row = await db
			.selectFrom("dynamic_secret_leases")
			.selectAll()
			.where("id", "=", lease.id)
			.executeTakeFirstOrThrow();
		expect(row.revoked_at).toBeTruthy();
		expect(Math.abs(new Date(row.revoked_at!).getTime() - expiresAt.getTime()) / 1000).toBeLessThan(60);

		const rows = await auditRows();
		expect(rows.filter(row2 => row2.action === "dynamic_secret_lease_expired")).toHaveLength(1);
		expect(JSON.stringify(rows)).not.toContain(LEASE_PASSWORD);
	});

	test("manual revoke drops the credential immediately", async () => {
		const { lease } = await createTestLease();
		seenRevoke = null;

		await DynamicSecretService.revokeLease(lease.id, seed.org.id, seed.masterUser.id);
		expect(seenRevoke?.credential).toMatchObject({ password: LEASE_PASSWORD });
	});

	test("a failed revoke leaves the lease active and writes no success audit", async () => {
		const { lease } = await createTestLease();
		PostgresEngine.prototype.revokeCredentials = async () => {
			throw new Error("database unavailable");
		};

		await expect(
			DynamicSecretService.revokeLease(lease.id, seed.org.id, seed.masterUser.id),
		).rejects.toMatchObject({ code: "LEASE_REVOKE_FAILED", statusCode: 502 });

		const db = await getDB();
		const row = await db
			.selectFrom("dynamic_secret_leases")
			.selectAll()
			.where("id", "=", lease.id)
			.executeTakeFirstOrThrow();
		expect(row.revoked_at).toBeNull();
		const rows = await auditRows();
		expect(rows.filter(entry => entry.action === "dynamic_secret_lease_revoked")).toHaveLength(0);
	});

	test("a failed expiry drop leaves the lease active and writes no expiry audit", async () => {
		const { lease } = await createTestLease();
		const db = await getDB();
		await db
			.updateTable("dynamic_secret_leases")
			.set({ expires_at: new Date(Date.now() - 1_000) })
			.where("id", "=", lease.id)
			.execute();
		PostgresEngine.prototype.revokeCredentials = async () => {
			throw new Error("database unavailable");
		};

		const result = await DynamicLeaseExpiryWorker.runOnce();
		expect(result.cleaned).toBe(0);
		const row = await db
			.selectFrom("dynamic_secret_leases")
			.selectAll()
			.where("id", "=", lease.id)
			.executeTakeFirstOrThrow();
		expect(row.revoked_at).toBeNull();
		const rows = await auditRows();
		expect(rows.filter(entry => entry.action === "dynamic_secret_lease_expired")).toHaveLength(0);
	});
});

describe("agent vault: rotation with versions", () => {
	async function createRotationPolicy(cron = "0 2 * * *", options?: { isProtected?: boolean }) {
		const { publicKey, privateKey } = generateKeyPair();
		const app = await seedApp(seed.org.id, { isManagedSecret: true, publicKey, privateKey });
		const envType = await seedEnvType(seed.org.id, app.id, { isProtected: options?.isProtected });
		const policy = await RotationService.createPolicy({
			org_id: seed.org.id,
			app_id: app.id,
			env_type_id: envType.id,
			variable_key: "DB_PASSWORD",
			engine_type: "postgres",
			schedule_cron: cron,
			dual_window_minutes: 60,
			enabled: true,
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

	test("a step schedule like 0 */6 * * * computes a valid next run time", async () => {
		const { policy } = await createRotationPolicy("0 */6 * * *");

		const next = new Date(policy.next_rotation_at);
		expect(Number.isNaN(next.getTime())).toBe(false);
		expect(next.getTime()).toBeGreaterThan(Date.now() - 1_000);
		expect(next.getMinutes()).toBe(0);
		expect(next.getHours() % 6).toBe(0);
	});

	test("keeps the connection config sealed in miniKMS and opens it for the engine", async () => {
		const { app, policy } = await createRotationPolicy();

		const db = await getDB();
		const stored = await db
			.selectFrom("rotation_policies")
			.selectAll()
			.where("id", "=", policy.id)
			.executeTakeFirstOrThrow();
		expect(JSON.stringify(stored)).not.toContain(ADMIN_PASSWORD);
		expect(isCredentialEnvelope(JSON.parse(stored.connection_config_encrypted as string))).toBe(true);
		// The policy response never exposes the stored config.
		expect(JSON.stringify(policy)).not.toContain(ADMIN_PASSWORD);
		expect(policy).not.toHaveProperty("connection_config_encrypted");

		await RotationService.rotatePolicy(policy.id, seed.org.id, seed.masterUser.id);
		expect(seenRotationConfig?.connectionConfig).toMatchObject({
			host: "db.internal",
			admin_user: "admin",
			admin_password: ADMIN_PASSWORD,
		});

		// Legacy app keys are irrelevant: the app is managed and unchanged.
		expect(app.id).toBeTruthy();
	});

	test("manual rotation adds exactly one version per rotation and the list never shows a value", async () => {
		const { policy } = await createRotationPolicy();

		let versions = await RotationService.getVersions(policy.id, seed.org.id);
		expect(versions).toHaveLength(0);

		await RotationService.rotatePolicy(policy.id, seed.org.id, seed.masterUser.id);
		versions = await RotationService.getVersions(policy.id, seed.org.id);
		expect(versions).toHaveLength(1);
		expect(versions[0]).toMatchObject({
			version: 1,
			actor: seed.masterUser.id,
			status: "active",
		});
		expect(Object.keys(versions[0]).sort()).toEqual(["actor", "created_at", "status", "version"]);
		expect(JSON.stringify(versions)).not.toContain(ROTATED_CREDENTIAL);

		await RotationService.rotatePolicy(policy.id, seed.org.id, seed.masterUser.id);
		versions = await RotationService.getVersions(policy.id, seed.org.id);
		expect(versions).toHaveLength(2);
		expect(versions.map(row => row.version)).toEqual([2, 1]);
		expect(JSON.stringify(versions)).not.toContain(ROTATED_CREDENTIAL);
	});

	test("the scheduler runs a due policy on its own and the dual window ends by revoking the old version", async () => {
		const { policy } = await createRotationPolicy();
		const db = await getDB();

		// Nothing called rotation by hand: the policy is simply due.
		await db
			.updateTable("rotation_policies")
			.set({ next_rotation_at: new Date(Date.now() - 60_000) })
			.where("id", "=", policy.id)
			.execute();

		const run = await RotationSchedulerWorker.runOnce();
		expect(run.rotated.some(row => row.policy_id === policy.id)).toBe(true);

		let versions = await RotationService.getVersions(policy.id, seed.org.id);
		expect(versions).toHaveLength(1);
		expect(versions[0]).toMatchObject({ version: 1, actor: "scheduler", status: "active" });

		// Second scheduled run starts the dual window for version 1's credential.
		await db
			.updateTable("rotation_policies")
			.set({ next_rotation_at: new Date(Date.now() - 1_000) })
			.where("id", "=", policy.id)
			.execute();
		await RotationSchedulerWorker.runOnce();

		// The window closes: the old credential is revoked and its version flips.
		await db
			.updateTable("rotation_state")
			.set({ old_credential_expires_at: new Date(Date.now() - 1_000) })
			.where("rotation_policy_id", "=", policy.id)
			.execute();
		await RotationSchedulerWorker.runOnce();

		expect(seenRotationRevokes.length).toBeGreaterThanOrEqual(1);
		versions = await RotationService.getVersions(policy.id, seed.org.id);
		expect(versions.find(row => row.version === 1)?.status).toBe("revoked");
		expect(versions.find(row => row.version === 2)?.status).toBe("active");

		const states = await RotationService.getRotationStates(policy.id, seed.org.id);
		expect(states.length).toBeGreaterThanOrEqual(2);
		expect(JSON.stringify(states)).not.toContain(ROTATED_CREDENTIAL);
	});

	test("a null next_rotation_at is not due and does not mint a credential", async () => {
		const { policy } = await createRotationPolicy();
		const db = await getDB();
		await db
			.updateTable("rotation_policies")
			.set({ next_rotation_at: null })
			.where("id", "=", policy.id as string)
			.execute();

		const run = await RotationSchedulerWorker.runOnce();
		expect(run.rotated.some(row => row.policy_id === policy.id)).toBe(false);
		expect(seenRotationConfig).toBeNull();
		expect(seenRotationRevokes).toHaveLength(0);
	});

	test("a protected environment is not rotated and does not mint a credential", async () => {
		const { policy } = await createRotationPolicy("0 2 * * *", { isProtected: true });
		const db = await getDB();
		await db
			.updateTable("rotation_policies")
			.set({ next_rotation_at: new Date(Date.now() - 60_000) })
			.where("id", "=", policy.id as string)
			.execute();

		const run = await RotationSchedulerWorker.runOnce();
		expect(run.rotated.some(row => row.policy_id === policy.id)).toBe(false);
		expect(seenRotationConfig).toBeNull();
		expect(seenRotationRevokes).toHaveLength(0);
		expect(await RotationService.getVersions(policy.id as string, seed.org.id)).toHaveLength(0);
	});

	test("a failed secret write drops the credential that rotation just minted", async () => {
		const { app, policy } = await createRotationPolicy();
		const db = await getDB();
		await db.updateTable("app").set({ public_key: "not-a-key" }).where("id", "=", app.id).execute();
		await invalidateCache(CacheKeys.app(app.id));

		await expect(
			RotationService.rotatePolicy(policy.id as string, seed.org.id, seed.masterUser.id),
		).rejects.toThrow();
		expect(seenRotationRevokes).toContain(ROTATED_CREDENTIAL);
		expect(await RotationService.getVersions(policy.id as string, seed.org.id)).toHaveLength(0);
	});

	test("createPolicy rejects an environment from another application", async () => {
		const { publicKey, privateKey } = generateKeyPair();
		const app = await seedApp(seed.org.id, { isManagedSecret: true, publicKey, privateKey });
		const otherApp = await seedApp(seed.org.id);
		const envType = await seedEnvType(seed.org.id, otherApp.id);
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
				connection_config: {
					host: "db.internal",
					database: "app",
					admin_user: "admin",
					admin_password: ADMIN_PASSWORD,
				},
			}),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
		const rows = await (await getDB()).selectFrom("rotation_policies").select("id").execute();
		expect(rows).toHaveLength(0);
		expect(seenRotationConfig).toBeNull();
	});
});

describe("agent vault: vault policy wildcards fail closed", () => {
	test("vault policy star does not match", async () => {
		const { app, envType, engine } = await createTestEngine({ grantPolicies: false });

		// Creating a subject or resource "*" is refused with 422.
		await expect(
			VaultPolicyService.createPolicy({
				org_id: seed.org.id,
				subject: "*",
				action: "issue",
				resource: engine.id,
			}),
		).rejects.toMatchObject({ statusCode: 422 });
		await expect(
			VaultPolicyService.createPolicy({
				org_id: seed.org.id,
				subject: seed.masterUser.id,
				action: "issue",
				resource: "*",
			}),
		).rejects.toMatchObject({ statusCode: 422 });

		// Creating an action "*" is refused outright as well.
		await expect(
			VaultPolicyService.createPolicy({
				org_id: seed.org.id,
				subject: seed.masterUser.id,
				action: "*" as unknown as VaultPolicyAction,
				resource: engine.id,
			}),
		).rejects.toMatchObject({ statusCode: 422 });

		// The same 422 on create over HTTP.
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
			have_api_access: true,
		});
		const created = await testRequest("/api/dynamic_secret/policies", {
			method: "POST",
			surface: "management",
			token: seed.masterUser.token,
			body: { subject: "*", action: "issue", resource: engine.id },
		});
		expect(created.status).toBe(422);

		// A stored "*" (planted before the rule existed) allows nothing.
		const db = await getDB();
		await db
			.insertInto("vault_access_policies")
			.values([
				{
					id: crypto.randomUUID(),
					org_id: seed.org.id,
					subject: "*",
					action: "issue" as VaultPolicyAction,
					resource: engine.id,
					effect: "allow",
					created_at: new Date(),
					updated_at: new Date(),
				},
				{
					id: crypto.randomUUID(),
					org_id: seed.org.id,
					subject: seed.masterUser.id,
					action: "issue" as VaultPolicyAction,
					resource: "*",
					effect: "allow",
					created_at: new Date(),
					updated_at: new Date(),
				},
			])
			.execute();
		// A stored action "*" cannot even exist (the column check refuses it),
		// and the matcher fails closed for a stored "*" in any of the three
		// fields, so no legacy row can ever widen access again.
		const matches = (
			VaultPolicyService as unknown as {
				matches: (
					row: { subject: string; action: string; resource: string },
					subject: string,
					action: string,
					resource: string,
				) => boolean;
			}
		).matches.bind(VaultPolicyService);
		const call = [seed.masterUser.id, "issue", engine.id] as const;
		expect(matches({ subject: "*", action: "issue", resource: engine.id }, ...call)).toBe(false);
		expect(matches({ subject: seed.masterUser.id, action: "*", resource: engine.id }, ...call)).toBe(false);
		expect(matches({ subject: seed.masterUser.id, action: "issue", resource: "*" }, ...call)).toBe(false);
		expect(matches({ subject: seed.masterUser.id, action: "issue", resource: engine.id }, ...call)).toBe(true);

		await expect(
			DynamicSecretService.createLease({
				engine_id: engine.id,
				app_id: app.id,
				env_type_id: envType.id,
				variable_key: "DATABASE_URL",
				org_id: seed.org.id,
				subject: seed.masterUser.id,
			}),
		).rejects.toMatchObject({ statusCode: 403, code: "POLICY_DENIED" });
		expect(seenGenerate).toBeNull();
	});
});

describe("agent vault: denial audit reasons", () => {
	function denialReason(row: { details: unknown }) {
		return (JSON.parse(String(row.details)) as { reason?: string }).reason;
	}

	test("explicit deny is audited as explicit_deny", async () => {
		const { app, envType, engine } = await createTestEngine({ grantPolicies: false });

		// An explicit deny wins over a matching allow.
		await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject: seed.masterUser.id,
			action: "issue",
			resource: engine.id,
			effect: "deny",
		});
		await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject: seed.masterUser.id,
			action: "issue",
			resource: engine.id,
			effect: "allow",
		});

		await expect(
			DynamicSecretService.createLease({
				engine_id: engine.id,
				app_id: app.id,
				env_type_id: envType.id,
				variable_key: "DATABASE_URL",
				org_id: seed.org.id,
				subject: seed.masterUser.id,
			}),
		).rejects.toMatchObject({ statusCode: 403, code: "POLICY_DENIED" });
		expect(seenGenerate).toBeNull();

		const denials = (await auditRows()).filter(row => row.action === "dynamic_secret_access_denied");
		expect(denials.map(denialReason)).toEqual(["explicit_deny"]);

		// A missing row stays no_matching_policy.
		const { app: otherApp, envType: otherEnv, engine: otherEngine } = await createTestEngine({
			grantPolicies: false,
			name: "secondary",
		});
		await expect(
			DynamicSecretService.createLease({
				engine_id: otherEngine.id,
				app_id: otherApp.id,
				env_type_id: otherEnv.id,
				variable_key: "DATABASE_URL",
				org_id: seed.org.id,
				subject: seed.masterUser.id,
			}),
		).rejects.toMatchObject({ statusCode: 403, code: "POLICY_DENIED" });
		const reasons = (await auditRows())
			.filter(row => row.action === "dynamic_secret_access_denied")
			.map(denialReason);
		expect(reasons).toContain("explicit_deny");
		expect(reasons).toContain("no_matching_policy");
	});

	test("a failed audit write still returns 403 POLICY_DENIED and logs no credential", async () => {
		const { app, envType, engine } = await createTestEngine({ grantPolicies: false });
		const originalNotify = AuditLogService.notifyAuditSystem;
		AuditLogService.notifyAuditSystem = async () => {
			throw new Error("audit backend unavailable");
		};

		try {
			await expect(
				DynamicSecretService.createLease({
					engine_id: engine.id,
					app_id: app.id,
					env_type_id: envType.id,
					variable_key: "DATABASE_URL",
					org_id: seed.org.id,
					subject: seed.masterUser.id,
				}),
			).rejects.toMatchObject({ statusCode: 403, code: "POLICY_DENIED" });
		} finally {
			AuditLogService.notifyAuditSystem = originalNotify;
		}

		// The deny happens before any credential exists, so nothing can leak.
		expect(seenGenerate).toBeNull();
		const leases = await (await getDB()).selectFrom("dynamic_secret_leases").select("id").execute();
		expect(leases).toHaveLength(0);
	});
});

describe("agent vault: lease reads are checked", () => {
	test("lease list requires permission and a use policy", async () => {
		const { app, envType, engine } = await createTestEngine();
		const lease = await DynamicSecretService.createLease({
			engine_id: engine.id,
			app_id: app.id,
			env_type_id: envType.id,
			variable_key: "DATABASE_URL",
			org_id: seed.org.id,
			subject: seed.masterUser.id,
		});

		// The list and read routes carry the same permission gate as lease
		// create and revoke: no can_manage_apps means 403 on all four.
		const outsider = await seedUser(seed.org.id, seed.roles.developer.id);
		const gated = await Promise.all([
			testRequest(`/api/dynamic_secret/engines/${engine.id}/leases`, {
				surface: "management",
				token: outsider.token,
			}),
			testRequest(`/api/dynamic_secret/leases/${lease.id}`, {
				surface: "management",
				token: outsider.token,
			}),
			testRequest(`/api/dynamic_secret/engines/${engine.id}/leases`, {
				method: "POST",
				surface: "management",
				token: outsider.token,
				body: {
					app_id: app.id,
					env_type_id: envType.id,
					variable_key: "DATABASE_URL",
				},
			}),
			testRequest(`/api/dynamic_secret/leases/${lease.id}/revoke`, {
				method: "POST",
				surface: "management",
				token: outsider.token,
			}),
		]);
		for (const denied of gated) {
			expect(denied.status).toBe(403);
		}

		// With the permission but without a matching use policy the list is
		// still denied with POLICY_DENIED.
		setupUserOrgTuples(outsider.id, seed.org.id, {
			is_admin: true,
			can_view: true,
			can_edit: true,
			have_api_access: true,
		});
		const noUsePolicy = await testRequest(`/api/dynamic_secret/engines/${engine.id}/leases`, {
			surface: "management",
			token: outsider.token,
		});
		expect(noUsePolicy.status).toBe(403);
		expect(await noUsePolicy.json<{ code: string }>()).toMatchObject({ code: "POLICY_DENIED" });

		// With a use policy the list succeeds and credential_data stays {}.
		await allowActions(engine.id, ["use"], outsider.id);
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
			have_api_access: true,
		});
		const listed = await testRequest(`/api/dynamic_secret/engines/${engine.id}/leases`, {
			surface: "management",
			token: seed.masterUser.token,
		});
		expect(listed.status).toBe(200);
		const rows = await listed.json<Array<{ id: string; credential_data: Record<string, unknown> }>>();
		expect(rows.map(row => row.id)).toContain(lease.id);
		for (const row of rows) {
			expect(row.credential_data).toEqual({});
		}
	});
});

describe("agent vault: cleanup is org-scoped", () => {
	test("http cleanup is limited to the caller org", async () => {
		// The caller's org has one expired lease.
		const { app, envType, engine } = await createTestEngine();
		const lease = await DynamicSecretService.createLease({
			engine_id: engine.id,
			app_id: app.id,
			env_type_id: envType.id,
			variable_key: "DATABASE_URL",
			org_id: seed.org.id,
			subject: seed.masterUser.id,
		});

		// A second org has its own expired lease.
		const other = await seedOrg({ orgSlug: `other-${crypto.randomUUID().slice(0, 8)}` });
		await EgressAllowlistService.grandfatherHost(other.org.id, "db.internal");
		const otherApp = await seedApp(other.org.id);
		const otherEnv = await seedEnvType(other.org.id, otherApp.id);
		const otherEngine = await DynamicSecretService.createEngine({
			org_id: other.org.id,
			engine_type: "postgres",
			name: "primary",
			config: engineConfig(ENGINE_PASSWORD),
		});
		for (const action of ["issue", "use", "revoke"] as const) {
			await VaultPolicyService.createPolicy({
				org_id: other.org.id,
				subject: other.masterUser.id,
				action,
				resource: otherEngine.id,
			});
		}
		const otherLease = await DynamicSecretService.createLease({
			engine_id: otherEngine.id,
			app_id: otherApp.id,
			env_type_id: otherEnv.id,
			variable_key: "DATABASE_URL",
			org_id: other.org.id,
			subject: other.masterUser.id,
		});

		const db = await getDB();
		await db
			.updateTable("dynamic_secret_leases")
			.set({ expires_at: new Date(Date.now() - 1_000) })
			.execute();

		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
			have_api_access: true,
		});
		const res = await testRequest("/api/dynamic_secret/leases/cleanup", {
			method: "POST",
			surface: "management",
			token: seed.masterUser.token,
		});
		expect(res.status).toBe(200);
		const body = await res.json<{ cleaned: number }>();
		expect(body.cleaned).toBe(1);

		// Only the caller's org is counted and cleaned.
		const row = await db
			.selectFrom("dynamic_secret_leases")
			.selectAll()
			.where("id", "=", lease.id)
			.executeTakeFirstOrThrow();
		expect(row.revoked_at).toBeTruthy();
		const otherRow = await db
			.selectFrom("dynamic_secret_leases")
			.selectAll()
			.where("id", "=", otherLease.id)
			.executeTakeFirstOrThrow();
		expect(otherRow.revoked_at).toBeNull();

		// The background worker may still scan every org.
		const run = await DynamicLeaseExpiryWorker.runOnce();
		expect(run.cleaned).toBe(1);
		const swept = await db
			.selectFrom("dynamic_secret_leases")
			.selectAll()
			.where("id", "=", otherLease.id)
			.executeTakeFirstOrThrow();
		expect(swept.revoked_at).toBeTruthy();
	});
});
