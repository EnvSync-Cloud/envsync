/**
 * Dynamic and rotation egress: a dial runs only for an allowlisted host.
 *
 * Proof tests for DEV-180 (NEW-4):
 * - "unlisted host is rejected before connect"
 * - "egress allowlist add requires step-up"
 * - "ssl true verifies the certificate"
 * - "explicit ssl false stays plaintext"
 *
 * The database drivers are mocked here: no test in this file opens a socket.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";

import { databaseTlsOptions } from "envsync-enterprise/services/database-tls.ts";
import { PostgresEngine as DynamicPostgresEngine } from "envsync-enterprise/services/dynamic-secret-engines/postgres.ts";
import { MySQLEngine as DynamicMySQLEngine } from "envsync-enterprise/services/dynamic-secret-engines/mysql.ts";
import { PostgresEngine as RotationPostgresEngine } from "envsync-enterprise/services/rotation-engines/postgres.engine.ts";
import { MySQLEngine as RotationMySQLEngine } from "envsync-enterprise/services/rotation-engines/mysql.engine.ts";
import { getRotationEngine } from "envsync-enterprise/services/rotation-engines/index.ts";
import { DynamicSecretService } from "envsync-enterprise/services/dynamic_secret.service.ts";
import { RotationService } from "envsync-enterprise/services/rotation.service.ts";
import { EgressAllowlistService } from "envsync-enterprise/services/egress.service.ts";
import { VaultPolicyService } from "envsync-enterprise/services/vault-policy.service.ts";

import { signTestJwt, verifySignedTestJwt } from "../helpers/signed-jwt";
import { cleanupDB, getDB, seedApp, seedEnvType, seedOrg, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: verifySignedTestJwt,
}));

const SUPERUSER_PASSWORD = "egress-superuser-password-1c2d";
const ADMIN_PASSWORD = "egress-admin-password-3e4f";
const CA_PEM = "-----BEGIN CERTIFICATE-----\nMIIegress-ca-pem\n-----END CERTIFICATE-----\n";

let seed: SeedOrgResult;
let appId = "";
let envTypeId = "";

function dynamicConfig(host: string, overrides: Record<string, unknown> = {}) {
	return {
		host,
		port: 5432,
		database: "app",
		superuser: { username: "dynroot", password: SUPERUSER_PASSWORD },
		creation_statements: ["CREATE ROLE \"{{name}}\" WITH LOGIN PASSWORD '{{password}}'"],
		default_ttl_seconds: 3600,
		max_ttl_seconds: 3600,
		...overrides,
	};
}

function rotationConfig(host: string, overrides: Record<string, unknown> = {}) {
	return {
		host,
		port: 5432,
		database: "app",
		admin_user: "rotadmin",
		admin_password: ADMIN_PASSWORD,
		role_template: "GRANT SELECT ON ALL TABLES IN SCHEMA public TO {{username}}",
		...overrides,
	};
}

async function allowIssue(resource: string) {
	for (const action of ["issue", "use", "revoke"] as const) {
		await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject: seed.masterUser.id,
			action,
			resource,
		});
	}
}

function elevatedToken(elevated: boolean) {
	const exp = Math.floor(Date.now() / 1000) + 15 * 60;
	return signTestJwt(seed.masterUser.authServiceId, {
		...(elevated ? { elevated_until: exp } : {}),
	});
}
beforeEach(async () => {
	await cleanupDB();
	seed = await seedOrg();
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
	});
	const app = await seedApp(seed.org.id, { name: "Egress App" });
	const env = await seedEnvType(seed.org.id, app.id, { name: "dev" });
	appId = app.id;
	envTypeId = env.id;
});

describe("dynamic and rotation egress allowlist", () => {
	test("unlisted host is rejected before connect", async () => {
		// Nothing on the allowlist yet: the host is unlisted.
		const engine = await DynamicSecretService.createEngine({
			org_id: seed.org.id,
			engine_type: "postgres",
			name: "prod-db",
			config: dynamicConfig("db.unlisted.example"),
		});
		await allowIssue(engine.id);

		let dials = 0;
		const originalGenerate = DynamicPostgresEngine.prototype.generateCredentials;
		DynamicPostgresEngine.prototype.generateCredentials = async function () {
			dials += 1;
			throw new Error("the engine must not run for an unlisted host");
		};
		const rotationEngine = getRotationEngine("postgres");
		const originalRotationGenerate = rotationEngine.generateCredential;
		rotationEngine.generateCredential = async () => {
			dials += 1;
			throw new Error("the rotation engine must not run for an unlisted host");
		};

		try {
			await expect(
				DynamicSecretService.createLease({
					engine_id: engine.id,
					app_id: appId,
					env_type_id: envTypeId,
					variable_key: "DATABASE_URL",
					org_id: seed.org.id,
					subject: seed.masterUser.id,
				}),
			).rejects.toThrow(/allowlist|not allowed/i);

			const policy = await RotationService.createPolicy({
				org_id: seed.org.id,
				app_id: appId,
				env_type_id: envTypeId,
				variable_key: "ROTATING_URL",
				engine_type: "postgres",
				schedule_cron: "0 * * * *",
				dual_window_minutes: 60,
				enabled: true,
				connection_config: rotationConfig("db.unlisted.example"),
			});
			await expect(RotationService.executeRotation(policy.id, seed.org.id)).rejects.toThrow(
				/allowlist|not allowed/i,
			);
		} finally {
			DynamicPostgresEngine.prototype.generateCredentials = originalGenerate;
			rotationEngine.generateCredential = originalRotationGenerate;
		}

		// Rejected before connect: no dial happened and no role was minted.
		expect(dials).toBe(0);
	});

	test("metadata and loopback hosts are rejected before connect", async () => {
		// Even a grandfathered row is not a way onto the metadata service
		// or the API host itself.
		await EgressAllowlistService.grandfatherHost(seed.org.id, "169.254.169.254");
		await EgressAllowlistService.grandfatherHost(seed.org.id, "127.0.0.1");

		let dials = 0;
		const originalGenerate = DynamicPostgresEngine.prototype.generateCredentials;
		DynamicPostgresEngine.prototype.generateCredentials = async function () {
			dials += 1;
			return { username: "x", password: "y" };
		};

		try {
			for (const host of ["169.254.169.254", "metadata.google.internal", "127.0.0.1", "localhost"]) {
				await expect(EgressAllowlistService.assertDialAllowed(seed.org.id, host)).rejects.toThrow(
					/not allowed/i,
				);
			}
			expect(dials).toBe(0);
		} finally {
			DynamicPostgresEngine.prototype.generateCredentials = originalGenerate;
		}
	});

	test("egress allowlist add requires step-up", async () => {
		const denied = await testRequest("/api/dynamic_secret/egress_allowlist", {
			method: "POST",
			surface: "management",
			token: await elevatedToken(false),
			body: { host: "db.internal" },
		});
		expect(denied.status).toBe(403);
		const deniedBody = await denied.json<{ code: string }>();
		expect(deniedBody.code).toBe("STEP_UP_REQUIRED");

		// The host is still unlisted, so nothing dials.
		await expect(EgressAllowlistService.assertDialAllowed(seed.org.id, "db.internal")).rejects.toThrow(
			/not allowed|allowlist/i,
		);

		const added = await testRequest("/api/dynamic_secret/egress_allowlist", {
			method: "POST",
			surface: "management",
			token: await elevatedToken(true),
			body: { host: "db.internal" },
		});
		expect(added.status).toBe(201);
		const addedBody = await added.json<{ host: string }>();
		expect(addedBody.host).toBe("db.internal");

		// With the row in place the same host passes the pre-dial check.
		await expect(EgressAllowlistService.assertDialAllowed(seed.org.id, "db.internal")).resolves.toBe(
			"db.internal",
		);
		// Metadata and loopback hosts are refused even with step-up.
		const metadata = await testRequest("/api/dynamic_secret/egress_allowlist", {
			method: "POST",
			surface: "management",
			token: await elevatedToken(true),
			body: { host: "169.254.169.254" },
		});
		expect(metadata.status).toBeGreaterThanOrEqual(400);
		expect((await metadata.json<{ code: string }>()).code).toBe("EGRESS_HOST_BLOCKED");
	});

	test("egress allowlist add accepts a live step_up_elevation without the JWT claim", async () => {
		const deviceJkt = "cut3-egress-device-jkt";
		const denied = await testRequest("/api/dynamic_secret/egress_allowlist", {
			method: "POST",
			surface: "management",
			token: await signTestJwt(seed.masterUser.authServiceId, { cnf: { jkt: deviceJkt } }),
			body: { host: "db.live-elevation.internal" },
		});
		expect(denied.status).toBe(403);
		expect((await denied.json<{ code: string }>()).code).toBe("STEP_UP_REQUIRED");

		const db = await getDB();
		await db
			.insertInto("step_up_elevation")
			.values({
				id: crypto.randomUUID(),
				user_id: seed.masterUser.id,
				org_id: seed.org.id,
				directory_user_id: seed.masterUser.authServiceId,
				session_key: deviceJkt,
				elevated_until: new Date(Date.now() + 5 * 60 * 1000),
				created_at: new Date(),
			})
			.execute();

		const added = await testRequest("/api/dynamic_secret/egress_allowlist", {
			method: "POST",
			surface: "management",
			token: await signTestJwt(seed.masterUser.authServiceId, { cnf: { jkt: deviceJkt } }),
			body: { host: "db.live-elevation.internal" },
		});
		expect(added.status).toBe(201);
		expect((await added.json<{ host: string }>()).host).toBe("db.live-elevation.internal");
	});

	test("vault access policy HTTP PATCH updates a row", async () => {
		const created = await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject: seed.masterUser.id,
			action: "issue",
			resource: "engine-http-1",
		});
		const patched = await testRequest(`/api/dynamic_secret/policies/${created.id}`, {
			method: "PATCH",
			surface: "management",
			token: await elevatedToken(false),
			body: { action: "use", effect: "deny" },
		});
		expect(patched.status).toBe(200);
		expect(await patched.json()).toMatchObject({
			id: created.id,
			subject: seed.masterUser.id,
			action: "use",
			resource: "engine-http-1",
			effect: "deny",
		});
	});

	test("the egress migration grandfathers stored engine and rotation hosts", async () => {
		const db = await getDB();
		await db
			.insertInto("dynamic_secret_engines")
			.values({
				id: "11111111-1111-4111-8111-111111111111",
				org_id: seed.org.id,
				engine_type: "postgres",
				name: "stored-engine",
				config: { host: "Stored-Engine.DB.Internal" },
				enabled: true,
				created_at: new Date(),
				updated_at: new Date(),
			})
			.execute();
		await db
			.insertInto("rotation_policies")
			.values({
				id: "22222222-2222-4222-8222-222222222222",
				org_id: seed.org.id,
				app_id: appId,
				env_type_id: envTypeId,
				variable_key: "ROTATING_URL",
				engine_type: "postgres",
				schedule_cron: "0 * * * *",
				dual_window_minutes: 60,
				enabled: false,
				connection_config_encrypted: JSON.stringify({ host: "stored-rotation.db.internal" }),
				created_at: new Date(),
				updated_at: new Date(),
			} as any)
			.execute();

		const { up } = await import("envsync-enterprise/migrations/051_dynamic_secret_egress.ts");
		await up(db);

		await expect(
			EgressAllowlistService.assertDialAllowed(seed.org.id, "stored-engine.db.internal"),
		).resolves.toBe("stored-engine.db.internal");
		await expect(
			EgressAllowlistService.assertDialAllowed(seed.org.id, "stored-rotation.db.internal"),
		).resolves.toBe("stored-rotation.db.internal");
	});

	test("a private or underscored host stays allowable", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "10.1.2.3");
		await EgressAllowlistService.grandfatherHost(seed.org.id, "DB_Primary.Internal");
		await expect(EgressAllowlistService.assertDialAllowed(seed.org.id, "10.1.2.3")).resolves.toBe("10.1.2.3");
		await expect(EgressAllowlistService.assertDialAllowed(seed.org.id, "db_primary.internal")).resolves.toBe(
			"db_primary.internal",
		);
	});

	test("a hostless aws-iam rotation reaches the engine", async () => {
		const engine = getRotationEngine("aws-iam");
		const original = engine.generateCredential;
		let calls = 0;
		engine.generateCredential = async () => {
			calls += 1;
			throw new Error("iam-engine-reached");
		};
		try {
			const policy = await RotationService.createPolicy({
				org_id: seed.org.id,
				app_id: appId,
				env_type_id: envTypeId,
				variable_key: "IAM_ACCESS_KEY",
				engine_type: "aws-iam",
				schedule_cron: "0 * * * *",
				dual_window_minutes: 60,
				enabled: true,
				connection_config: {
					iam_user: "rotation-user",
					region: "us-east-1",
					access_key_id: "not-a-real-access-key",
					secret_access_key: "not-a-real-secret",
				},
			});
			await expect(RotationService.executeRotation(policy.id, seed.org.id)).rejects.toThrow(/iam-engine-reached/);
			expect(calls).toBe(1);
		} finally {
			engine.generateCredential = original;
		}
	});
});

describe("dynamic and rotation database TLS", () => {
	type DialRecord = { options: Record<string, unknown>; queries: string[] };

	let realPg: unknown;
	let realMysql: unknown;
	let pgDials: DialRecord[];
	let mysqlDials: { options: Record<string, unknown>; queries: string[][] }[];

	beforeAll(async () => {
		realPg = { ...(await import("pg")) as Record<string, unknown> };
		realMysql = { ...(await import("mysql2/promise")) as Record<string, unknown> };

		pgDials = [];
		class FakePgClient {
			options: Record<string, unknown>;
			queries: string[] = [];
			constructor(options: Record<string, unknown>) {
				this.options = options;
				pgDials.push(this as unknown as DialRecord);
			}
			async connect() {}
			async query(text: string) {
				this.queries.push(text);
				return { rows: [] };
			}
			async end() {}
			escapeIdentifier(value: string) {
				return `"${value}"`;
			}
		}
		mock.module("pg", () => ({ Client: FakePgClient, Pool: class FakePool {} }));

		mysqlDials = [];
		const createConnection = async (options: Record<string, unknown>) => {
			const record = { options, queries: [] as string[][] };
			mysqlDials.push(record);
			return {
				execute: async (text: string, params?: unknown[]) => {
					record.queries.push([text, ...(params ?? []).map(value => String(value))]);
					return [[]];
				},
				query: async (text: string, params?: unknown[]) => {
					record.queries.push([text, ...(params ?? []).map(value => String(value))]);
					return [[]];
				},
				end: async () => {},
			};
		};
		mock.module("mysql2/promise", () => ({
			default: { createConnection, escapeId: (id: string) => `\`${id}\``, escape: (v: unknown) => `'${String(v)}'` },
			createConnection,
			escapeId: (id: string) => `\`${id}\``,
			escape: (v: unknown) => `'${String(v)}'`,
		}));
	});

	afterAll(() => {
		mock.module("pg", () => realPg as Record<string, unknown>);
		mock.module("mysql2/promise", () => realMysql as Record<string, unknown>);
	});

	beforeEach(() => {
		pgDials = [];
		mysqlDials = [];
	});

	test("ssl true verifies the certificate", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "db.tls.example");

		const engine = new DynamicPostgresEngine();
		await engine.generateCredentials(dynamicConfig("db.tls.example", { ssl: true, ca_pem: CA_PEM }), 900, seed.org.id);
		expect(pgDials.length).toBe(1);
		expect(pgDials[0]!.options.ssl).toEqual({ rejectUnauthorized: true, ca: CA_PEM });

		const rotationEngine = new RotationPostgresEngine();
		await rotationEngine.generateCredential({
			connectionConfig: rotationConfig("db.tls.example", { ssl: true, ca_pem: CA_PEM }),
			orgId: seed.org.id,
		});
		expect(pgDials.length).toBe(2);
		expect(pgDials[1]!.options.ssl).toEqual({ rejectUnauthorized: true, ca: CA_PEM });

		// Plaintext only when ssl is explicitly false: no ssl field is still
		// a verified TLS dial, never a downgrade.
		await engine.generateCredentials(dynamicConfig("db.tls.example"), 900, seed.org.id);
		expect(pgDials[2]!.options.ssl).toEqual({ rejectUnauthorized: true });

		// The same rules apply to the MySQL drivers.
		await EgressAllowlistService.grandfatherHost(seed.org.id, "mysql.tls.example");
		await new DynamicMySQLEngine().generateCredentials(
			{ ...dynamicConfig("mysql.tls.example", { ssl: true, ca_pem: CA_PEM }), port: 3306 },
			900,
			seed.org.id,
		);
		expect(mysqlDials[0]!.options.ssl).toEqual({ rejectUnauthorized: true, ca: CA_PEM });

		await new RotationMySQLEngine().generateCredential({
			connectionConfig: rotationConfig("mysql.tls.example", { ssl: true, ca_pem: CA_PEM }),
			orgId: seed.org.id,
		});
		expect(mysqlDials[1]!.options.ssl).toEqual({ rejectUnauthorized: true, ca: CA_PEM });

		// The shared builder never downgrades.
		expect(databaseTlsOptions({ ssl: true })).toEqual({ rejectUnauthorized: true });
		expect(databaseTlsOptions({ ssl: true, ca_pem: CA_PEM })).toEqual({ rejectUnauthorized: true, ca: CA_PEM });

		// No password appears in an engine error.
		try {
			await engine.generateCredentials(
				dynamicConfig("db.tls.example", { ssl: true, creation_statements: [] }),
				900,
				seed.org.id,
			);
			throw new Error("the empty creation statements must be rejected");
		} catch (error) {
			expect(String(error)).not.toContain(SUPERUSER_PASSWORD);
		}
	});

	test("a missing or non-envelope connection config does not dial", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "db.envelope.example");
		const db = await getDB();
		const rotationEngine = getRotationEngine("postgres");
		const originalRotationGenerate = rotationEngine.generateCredential;
		let dials = 0;
		rotationEngine.generateCredential = async () => {
			dials += 1;
			return { credential: "rotated" };
		};

		try {
			// A plaintext connection config is not a miniKMS envelope.
			const plaintextPolicy = await db
				.insertInto("rotation_policies")
				.values({
					id: "33333333-3333-4333-8333-333333333333",
					org_id: seed.org.id,
					app_id: appId,
					env_type_id: envTypeId,
					variable_key: "ROTATING_URL",
					engine_type: "postgres",
					schedule_cron: "0 * * * *",
					dual_window_minutes: 60,
					enabled: true,
					connection_config_encrypted: JSON.stringify(rotationConfig("db.envelope.example", { ssl: true })),
					created_at: new Date(),
					updated_at: new Date(),
				} as any)
				.returningAll()
				.executeTakeFirstOrThrow();

			await expect(
				RotationService.executeRotation(plaintextPolicy.id, seed.org.id),
			).rejects.toThrow(/envelope/i);

			// A missing config is the same refusal.
			const missingPolicy = await db
				.insertInto("rotation_policies")
				.values({
					id: "44444444-4444-4444-8444-444444444444",
					org_id: seed.org.id,
					app_id: appId,
					env_type_id: envTypeId,
					variable_key: "ROTATING_URL_2",
					engine_type: "postgres",
					schedule_cron: "0 * * * *",
					dual_window_minutes: 60,
					enabled: true,
					connection_config_encrypted: null,
					created_at: new Date(),
					updated_at: new Date(),
				} as any)
				.returningAll()
				.executeTakeFirstOrThrow();

			await expect(RotationService.executeRotation(missingPolicy.id, seed.org.id)).rejects.toThrow(
				/envelope/i,
			);
		} finally {
			rotationEngine.generateCredential = originalRotationGenerate;
		}

		expect(dials).toBe(0);
	});

	test("explicit ssl false stays plaintext", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "db.plaintext.example");

		const engine = new DynamicPostgresEngine();
		await engine.generateCredentials(dynamicConfig("db.plaintext.example", { ssl: false }), 900, seed.org.id);
		expect(pgDials.length).toBe(1);
		expect(pgDials[0]!.options.ssl).toBe(false);

		const rotationEngine = new RotationPostgresEngine();
		await rotationEngine.generateCredential({
			connectionConfig: rotationConfig("db.plaintext.example", { ssl: false }),
			orgId: seed.org.id,
		});
		expect(pgDials[1]!.options.ssl).toBe(false);

		await EgressAllowlistService.grandfatherHost(seed.org.id, "mysql.plaintext.example");
		await new DynamicMySQLEngine().generateCredentials(
			{ ...dynamicConfig("mysql.plaintext.example", { ssl: false }), port: 3306 },
			900,
			seed.org.id,
		);
		expect(mysqlDials[mysqlDials.length - 1]!.options.ssl).toBeFalsy();

		// The engine response shows ssl: false and no password.
		const created = await DynamicSecretService.createEngine({
			org_id: seed.org.id,
			engine_type: "postgres",
			name: "plaintext-db",
			config: dynamicConfig("db.plaintext.example", { ssl: false }),
		});
		const fetched = await DynamicSecretService.getEngine(created.id, seed.org.id);
		expect((fetched.config as Record<string, unknown>).ssl).toBe(false);
		const serialized = JSON.stringify(fetched);
		expect(serialized).not.toContain(SUPERUSER_PASSWORD);
		expect(serialized).toContain("db.plaintext.example");
	});

	test("a missing org and a non-canonical loopback do not dial", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "db.tls.example");
		await EgressAllowlistService.grandfatherHost(seed.org.id, "0.0.0.0");

		const engine = new DynamicPostgresEngine();
		const rotationEngine = new RotationPostgresEngine();

		await expect(engine.generateCredentials(dynamicConfig("db.tls.example"), 900)).rejects.toThrow(/not allowed/i);
		await expect(engine.generateCredentials(dynamicConfig("db.tls.example"), 900, "")).rejects.toThrow(/not allowed/i);
		await expect(
			rotationEngine.generateCredential({ connectionConfig: rotationConfig("db.tls.example") }),
		).rejects.toThrow(/not allowed/i);

		for (const host of ["127.1", "2130706433", "0.0.0.0"]) {
			await expect(engine.generateCredentials(dynamicConfig(host), 900, seed.org.id)).rejects.toThrow();
			await expect(
				rotationEngine.generateCredential({
					connectionConfig: rotationConfig(host),
					orgId: seed.org.id,
				}),
			).rejects.toThrow();
		}

		await expect(
			new DynamicMySQLEngine().generateCredentials({ ...dynamicConfig("127.1"), port: 3306 }, 900, seed.org.id),
		).rejects.toThrow();

		expect(pgDials.length).toBe(0);
		expect(mysqlDials.length).toBe(0);
	});

	test("the dial uses the normalized allowlisted host", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "DB.TLS.example.");
		await EgressAllowlistService.grandfatherHost(seed.org.id, "MYSQL.TLS.example.");

		const engine = new DynamicPostgresEngine();
		const minted = await engine.generateCredentials(dynamicConfig("DB.TLS.example."), 900, seed.org.id);
		expect(pgDials[0]!.options.host).toBe("db.tls.example");
		expect(minted.host).toBe("db.tls.example");
		expect(String(minted.connection_string)).toMatch(/@db\.tls\.example:5432\/app$/);

		const rotationEngine = new RotationPostgresEngine();
		const rotated = await rotationEngine.generateCredential({
			connectionConfig: rotationConfig("DB.TLS.example."),
			orgId: seed.org.id,
		});
		expect(pgDials[1]!.options.host).toBe("db.tls.example");
		expect(rotated.credential).toMatch(/@db\.tls\.example:5432\/app$/);
		expect(rotated.metadata?.host).toBe("db.tls.example");

		await engine.revokeCredentials(dynamicConfig("DB.TLS.example."), { username: "envsync_user" }, seed.org.id);
		expect(pgDials[2]!.options.host).toBe("db.tls.example");

		await rotationEngine.revokeCredential(
			{ connectionConfig: rotationConfig("DB.TLS.example."), orgId: seed.org.id },
			"postgresql://envsync_user:placeholder@db.tls.example:5432/app",
		);
		expect(pgDials[3]!.options.host).toBe("db.tls.example");

		const mysqlMinted = await new DynamicMySQLEngine().generateCredentials(
			{ ...dynamicConfig("MYSQL.TLS.example."), port: 3306 },
			900,
			seed.org.id,
		);
		expect(mysqlDials[0]!.options.host).toBe("mysql.tls.example");
		expect(String(mysqlMinted.connection_string)).toMatch(/@mysql\.tls\.example:3306\/app$/);

		const mysqlRotated = await new RotationMySQLEngine().generateCredential({
			connectionConfig: { ...rotationConfig("MYSQL.TLS.example."), port: 3306 },
			orgId: seed.org.id,
		});
		expect(mysqlDials[1]!.options.host).toBe("mysql.tls.example");
		expect(mysqlRotated.credential).toMatch(/@mysql\.tls\.example:3306\/app$/);

		await new DynamicMySQLEngine().revokeCredentials(
			{ ...dynamicConfig("MYSQL.TLS.example."), port: 3306 },
			{ username: "envsync_user" },
			seed.org.id,
		);
		expect(mysqlDials[2]!.options.host).toBe("mysql.tls.example");

		await new RotationMySQLEngine().revokeCredential(
			{ connectionConfig: { ...rotationConfig("MYSQL.TLS.example."), port: 3306 }, orgId: seed.org.id },
			"mysql://envsync_user:placeholder@mysql.tls.example:3306/app",
		);
		expect(mysqlDials[3]!.options.host).toBe("mysql.tls.example");
	});
});
