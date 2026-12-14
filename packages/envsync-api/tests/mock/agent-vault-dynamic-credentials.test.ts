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
import { getRotationEngine } from "envsync-enterprise/services/rotation-engines/index.ts";
import { RotationSchedulerWorker } from "envsync-enterprise/services/rotation-scheduler.worker.ts";
import { RotationService } from "envsync-enterprise/services/rotation.service.ts";
import { VaultPolicyService } from "envsync-enterprise/services/vault-policy.service.ts";

import { generateKeyPair } from "@/helpers/key-store";
import { invalidateCache } from "@/helpers/cache";
import { CacheKeys } from "@/helpers/cache-keys";

import { cleanupDB, getDB, seedApp, seedEnvType, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";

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

async function allowAllActions() {
	for (const action of ["issue", "use", "revoke", "rotate", "inject"] as const) {
		await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject: seed.masterUser.id,
			action,
			resource: "*",
		});
	}
}

async function auditRows() {
	const db = await getDB();
	return db.selectFrom("audit_log").selectAll().where("org_id", "=", seed.org.id).execute();
}

async function createTestEngine() {
	const app = await seedApp(seed.org.id);
	const envType = await seedEnvType(seed.org.id, app.id);
	const engine = await DynamicSecretService.createEngine({
		org_id: seed.org.id,
		engine_type: "postgres",
		name: "primary",
		config: engineConfig(ENGINE_PASSWORD),
	});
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
		await allowAllActions();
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
		await allowAllActions();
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
		const { app, envType, engine } = await createTestEngine();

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
		await allowAllActions();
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
		await allowAllActions();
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
		await allowAllActions();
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
		await allowAllActions();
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
		await allowAllActions();
		const { lease } = await createTestLease();
		seenRevoke = null;

		await DynamicSecretService.revokeLease(lease.id, seed.org.id, seed.masterUser.id);
		expect(seenRevoke?.credential).toMatchObject({ password: LEASE_PASSWORD });
	});

	test("a failed revoke leaves the lease active and writes no success audit", async () => {
		await allowAllActions();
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
		await allowAllActions();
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
		return { app, envType, policy };
	}

	test("a step schedule like 0 */6 * * * computes a valid next run time", async () => {
		await allowAllActions();
		const { policy } = await createRotationPolicy("0 */6 * * *");

		const next = new Date(policy.next_rotation_at);
		expect(Number.isNaN(next.getTime())).toBe(false);
		expect(next.getTime()).toBeGreaterThan(Date.now() - 1_000);
		expect(next.getMinutes()).toBe(0);
		expect(next.getHours() % 6).toBe(0);
	});

	test("keeps the connection config sealed in miniKMS and opens it for the engine", async () => {
		await allowAllActions();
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
		await allowAllActions();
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
		await allowAllActions();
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
		await allowAllActions();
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
		await allowAllActions();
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
		await allowAllActions();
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
