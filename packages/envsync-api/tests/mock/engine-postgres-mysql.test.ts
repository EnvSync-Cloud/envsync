/**
 * Postgres and MySQL engine coverage for the dynamic and rotation engines.
 *
 * Proof tests for DEV-182 (TP-8):
 * - "unlisted host is rejected before connect"
 * - "ssl true verifies the certificate"
 * - "explicit ssl false stays plaintext"
 * - "creation statements receive the generated user"
 *
 * The database drivers are mocked here: no test in this file opens a socket
 * except the isolated test database used by the suite harness. `aws-iam` and
 * `azure-sp` stay out of this item.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";

import { PostgresEngine as DynamicPostgresEngine } from "envsync-enterprise/services/dynamic-secret-engines/postgres.ts";
import { MySQLEngine as DynamicMySQLEngine } from "envsync-enterprise/services/dynamic-secret-engines/mysql.ts";
import { PostgresEngine as RotationPostgresEngine } from "envsync-enterprise/services/rotation-engines/postgres.engine.ts";
import { MySQLEngine as RotationMySQLEngine } from "envsync-enterprise/services/rotation-engines/mysql.engine.ts";
import { EgressAllowlistService } from "envsync-enterprise/services/egress.service.ts";

import { cleanupDB, seedOrg, type SeedOrgResult } from "../helpers/db";

const SUPERUSER_PASSWORD = "engine-superuser-password-1c2d";
const ADMIN_PASSWORD = "engine-admin-password-3e4f";
const CA_PEM = "-----BEGIN CERTIFICATE-----\nMIIengine-ca-pem\n-----END CERTIFICATE-----\n";

let seed: SeedOrgResult;

function dynamicConfig(host: string, overrides: Record<string, unknown> = {}) {
	return {
		host,
		port: 5432,
		database: "app",
		superuser: { username: "dynroot", password: SUPERUSER_PASSWORD },
		creation_statements: [
			`CREATE ROLE "{{name}}" WITH LOGIN PASSWORD '{{password}}'`,
			`ALTER ROLE "{{name}}" VALID UNTIL '{{expiration}}'`,
			`GRANT CONNECT ON DATABASE "{{database}}" TO "{{name}}"`,
		],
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

/** The password a driver was asked to set, read back from the rendered SQL. */
function passwordFromSql(sql: string): string {
	return /(?:PASSWORD|IDENTIFIED BY)\s+'([^']+)'/.exec(sql)?.[1] ?? "";
}

type PgDial = { options: Record<string, unknown>; queries: string[] };
type MysqlDial = { options: Record<string, unknown>; queries: string[][] };

let realPg: unknown;
let realMysql: unknown;
let pgDials: PgDial[];
let mysqlDials: MysqlDial[];
/** When set, the next driver query throws like a real server error. */
let pgQueryFails = false;
let mysqlQueryFails = false;

beforeAll(async () => {
	realPg = { ...((await import("pg")) as Record<string, unknown>) };
	realMysql = { ...((await import("mysql2/promise")) as Record<string, unknown>) };

	pgDials = [];
	class FakePgClient {
		options: Record<string, unknown>;
		queries: string[] = [];
		constructor(options: Record<string, unknown>) {
			this.options = options;
			pgDials.push(this as unknown as PgDial);
		}
		async connect() {}
		async query(text: string) {
			this.queries.push(text);
			if (pgQueryFails) throw new Error('syntax error at or near "ROLE"');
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
		const record: MysqlDial = { options, queries: [] };
		mysqlDials.push(record);
		return {
			execute: async (text: string, params?: unknown[]) => {
				record.queries.push([text, ...(params ?? []).map(value => String(value))]);
				if (mysqlQueryFails) throw new Error("syntax error near 'CREATE'");
				return [[]];
			},
			query: async (text: string, params?: unknown[]) => {
				record.queries.push([text, ...(params ?? []).map(value => String(value))]);
				if (mysqlQueryFails) throw new Error("syntax error near 'CREATE'");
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

beforeEach(async () => {
	pgDials = [];
	mysqlDials = [];
	pgQueryFails = false;
	mysqlQueryFails = false;
	await cleanupDB();
	seed = await seedOrg();
});

describe("postgres and mysql engine dial rules", () => {
	test("unlisted host is rejected before connect", async () => {
		// Nothing is on the allowlist, so every engine must refuse before
		// its driver runs: no dial and no role for an unlisted host.
		const dynamicPg = new DynamicPostgresEngine();
		const dynamicMysql = new DynamicMySQLEngine();
		const rotationPg = new RotationPostgresEngine();
		const rotationMysql = new RotationMySQLEngine();

		await expect(
			dynamicPg.generateCredentials(dynamicConfig("db.unlisted.example"), 900, seed.org.id),
		).rejects.toThrow(/allowlist|not allowed/i);
		await expect(
			dynamicMysql.generateCredentials({ ...dynamicConfig("db.unlisted.example"), port: 3306 }, 900, seed.org.id),
		).rejects.toThrow(/allowlist|not allowed/i);
		await expect(
			rotationPg.generateCredential({
				connectionConfig: rotationConfig("db.unlisted.example"),
				orgId: seed.org.id,
			}),
		).rejects.toThrow(/allowlist|not allowed/i);
		await expect(
			rotationMysql.generateCredential({
				connectionConfig: { ...rotationConfig("db.unlisted.example"), port: 3306 },
				orgId: seed.org.id,
			}),
		).rejects.toThrow(/allowlist|not allowed/i);

		// Revocation is refused the same way, still before any driver call.
		await expect(
			dynamicPg.revokeCredentials(dynamicConfig("db.unlisted.example"), { username: "envsync_user" }, seed.org.id),
		).rejects.toThrow(/allowlist|not allowed/i);
		await expect(
			dynamicMysql.revokeCredentials(
				{ ...dynamicConfig("db.unlisted.example"), port: 3306 },
				{ username: "envsync_user" },
				seed.org.id,
			),
		).rejects.toThrow(/allowlist|not allowed/i);
		await expect(
			rotationPg.revokeCredential(
				{ connectionConfig: rotationConfig("db.unlisted.example"), orgId: seed.org.id },
				"postgresql://envsync_user:placeholder@db.unlisted.example:5432/app",
			),
		).rejects.toThrow(/allowlist|not allowed/i);
		await expect(
			rotationMysql.revokeCredential(
				{ connectionConfig: { ...rotationConfig("db.unlisted.example"), port: 3306 }, orgId: seed.org.id },
				"mysql://envsync_user:placeholder@db.unlisted.example:3306/app",
			),
		).rejects.toThrow(/allowlist|not allowed/i);

		expect(pgDials.length).toBe(0);
		expect(mysqlDials.length).toBe(0);
	});
});

describe("postgres and mysql engine TLS", () => {
	test("ssl true verifies the certificate", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "db.tls.example");
		await EgressAllowlistService.grandfatherHost(seed.org.id, "mysql.tls.example");

		await new DynamicPostgresEngine().generateCredentials(
			dynamicConfig("db.tls.example", { ssl: true, ca_pem: CA_PEM }),
			900,
			seed.org.id,
		);
		expect(pgDials[0]!.options.ssl).toEqual({ rejectUnauthorized: true, ca: CA_PEM });

		await new RotationPostgresEngine().generateCredential({
			connectionConfig: rotationConfig("db.tls.example", { ssl: true, ca_pem: CA_PEM }),
			orgId: seed.org.id,
		});
		expect(pgDials[1]!.options.ssl).toEqual({ rejectUnauthorized: true, ca: CA_PEM });

		// No ssl field is still a verified TLS dial — never a downgrade.
		await new DynamicPostgresEngine().generateCredentials(dynamicConfig("db.tls.example"), 900, seed.org.id);
		expect(pgDials[2]!.options.ssl).toEqual({ rejectUnauthorized: true });

		await new DynamicMySQLEngine().generateCredentials(
			{ ...dynamicConfig("mysql.tls.example", { ssl: true, ca_pem: CA_PEM }), port: 3306 },
			900,
			seed.org.id,
		);
		expect(mysqlDials[0]!.options.ssl).toEqual({ rejectUnauthorized: true, ca: CA_PEM });

		await new RotationMySQLEngine().generateCredential({
			connectionConfig: { ...rotationConfig("mysql.tls.example", { ssl: true, ca_pem: CA_PEM }), port: 3306 },
			orgId: seed.org.id,
		});
		expect(mysqlDials[1]!.options.ssl).toEqual({ rejectUnauthorized: true, ca: CA_PEM });

		await new DynamicMySQLEngine().generateCredentials(
			{ ...dynamicConfig("mysql.tls.example"), port: 3306 },
			900,
			seed.org.id,
		);
		expect(mysqlDials[2]!.options.ssl).toEqual({ rejectUnauthorized: true });
	});

	test("explicit ssl false stays plaintext", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "db.plaintext.example");
		await EgressAllowlistService.grandfatherHost(seed.org.id, "mysql.plaintext.example");

		await new DynamicPostgresEngine().generateCredentials(
			dynamicConfig("db.plaintext.example", { ssl: false }),
			900,
			seed.org.id,
		);
		expect(pgDials[0]!.options.ssl).toBe(false);

		await new RotationPostgresEngine().generateCredential({
			connectionConfig: rotationConfig("db.plaintext.example", { ssl: false }),
			orgId: seed.org.id,
		});
		expect(pgDials[1]!.options.ssl).toBe(false);

		await new DynamicMySQLEngine().generateCredentials(
			{ ...dynamicConfig("mysql.plaintext.example", { ssl: false }), port: 3306 },
			900,
			seed.org.id,
		);
		expect(mysqlDials[0]!.options.ssl).toBeFalsy();

		await new RotationMySQLEngine().generateCredential({
			connectionConfig: { ...rotationConfig("mysql.plaintext.example", { ssl: false }), port: 3306 },
			orgId: seed.org.id,
		});
		expect(mysqlDials[1]!.options.ssl).toBeFalsy();
	});
});

describe("postgres and mysql engine statement rendering", () => {
	test("creation statements receive the generated user", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "db.statements.example");
		await EgressAllowlistService.grandfatherHost(seed.org.id, "mysql.statements.example");

		// Dynamic Postgres: every creation statement renders the generated
		// user, and the templates receive password, expiration and database.
		const dynamicPg = new DynamicPostgresEngine();
		const pgMinted = await dynamicPg.generateCredentials(dynamicConfig("db.statements.example"), 900, seed.org.id);
		expect(pgMinted.username).toStartWith("envsync_");
		const pgStatements = pgDials[0]!.queries;
		expect(pgStatements.length).toBe(3);
		for (const rendered of pgStatements) {
			expect(rendered).toContain(pgMinted.username);
		}
		expect(pgStatements[0]).toContain(`PASSWORD '${pgMinted.password}'`);
		expect(pgStatements[1]).toMatch(/VALID UNTIL '\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
		expect(pgStatements[2]).toContain('"app"');

		// Dynamic MySQL: the same templates reach the driver's execute.
		const dynamicMysql = new DynamicMySQLEngine();
		const mysqlMinted = await dynamicMysql.generateCredentials(
			{
				...dynamicConfig("mysql.statements.example", {
					creation_statements: [
						`CREATE USER '{{name}}'@'%' IDENTIFIED BY '{{password}}'`,
						`GRANT SELECT ON {{database}}.* TO '{{name}}'`,
					],
				}),
				port: 3306,
			},
			900,
			seed.org.id,
		);
		expect(mysqlMinted.username).toStartWith("envsync_");
		const mysqlStatements = mysqlDials[0]!.queries.map(parts => parts[0]!);
		expect(mysqlStatements.length).toBe(2);
		for (const rendered of mysqlStatements) {
			expect(rendered).toContain(mysqlMinted.username);
		}
		expect(mysqlStatements[0]).toContain(`IDENTIFIED BY '${mysqlMinted.password}'`);
		expect(mysqlStatements[1]).toContain("app.*");

		// Rotation Postgres: the role template receives the generated user
		// as the escaped identifier the CREATE ROLE statement uses.
		const rotationPg = new RotationPostgresEngine();
		const pgRotated = await rotationPg.generateCredential({
			connectionConfig: rotationConfig("db.statements.example", {
				role_template: "GRANT SELECT ON ALL TABLES IN SCHEMA public TO {{username}}",
			}),
			orgId: seed.org.id,
		});
		const rotationPgStatements = pgDials[pgDials.length - 1]!.queries;
		const pgRotatedUsername = String(pgRotated.metadata?.username);
		expect(pgRotatedUsername).toStartWith("envsync_");
		expect(rotationPgStatements[0]).toContain(`CREATE ROLE "${pgRotatedUsername}"`);
		expect(rotationPgStatements[0]).toContain("WITH LOGIN PASSWORD");
		expect(rotationPgStatements[1]).toBe(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO "${pgRotatedUsername}"`);

		// Rotation MySQL: the grant template receives the generated user as
		// the backticked identifier the CREATE USER statement uses.
		const rotationMysql = new RotationMySQLEngine();
		const mysqlRotated = await rotationMysql.generateCredential({
			connectionConfig: {
				...rotationConfig("mysql.statements.example", { grant_template: "GRANT SELECT ON `app`.* TO {{username}}" }),
				port: 3306,
			},
			orgId: seed.org.id,
		});
		const rotationMysqlStatements = mysqlDials[mysqlDials.length - 1]!.queries.map(parts => parts[0]!);
		const mysqlRotatedUsername = String(mysqlRotated.metadata?.username);
		expect(mysqlRotatedUsername).toStartWith("envsync_");
		expect(rotationMysqlStatements[0]).toContain(`CREATE USER \`${mysqlRotatedUsername}\``);
		expect(rotationMysqlStatements[1]).toBe(`GRANT SELECT ON \`app\`.* TO \`${mysqlRotatedUsername}\``);
		expect(rotationMysqlStatements[2]).toBe("FLUSH PRIVILEGES");
	});

	test("validateConfig refuses an incomplete engine config", () => {
		const dynamicPg = new DynamicPostgresEngine();
		expect(() => dynamicPg.validateConfig({})).toThrow("host is required");
		expect(() => dynamicPg.validateConfig({ host: "db.example" })).toThrow("database is required");
		expect(() => dynamicPg.validateConfig({ host: "db.example", database: "app" })).toThrow(
			"superuser.username is required",
		);
		expect(() =>
			dynamicPg.validateConfig({ host: "db.example", database: "app", superuser: { username: "dynroot" } }),
		).toThrow("superuser.password is required");
		expect(() =>
			dynamicPg.validateConfig({
				host: "db.example",
				database: "app",
				superuser: { username: "dynroot", password: SUPERUSER_PASSWORD },
			}),
		).toThrow("at least one creation statement is required");
		expect(() =>
			dynamicPg.validateConfig({
				host: "db.example",
				database: "app",
				superuser: { username: "dynroot", password: SUPERUSER_PASSWORD },
				creation_statements: [],
			}),
		).toThrow("at least one creation statement is required");
		expect(() => dynamicPg.validateConfig(dynamicConfig("db.example"))).not.toThrow();

		const dynamicMysql = new DynamicMySQLEngine();
		expect(() => dynamicMysql.validateConfig({})).toThrow("host is required");
		expect(() => dynamicMysql.validateConfig({ host: "db.example" })).toThrow("database is required");
		expect(() => dynamicMysql.validateConfig({ host: "db.example", database: "app" })).toThrow(
			"superuser.username is required",
		);
		expect(() =>
			dynamicMysql.validateConfig({ host: "db.example", database: "app", superuser: { username: "dynroot" } }),
		).toThrow("superuser.password is required");
		expect(() =>
			dynamicMysql.validateConfig({
				host: "db.example",
				database: "app",
				superuser: { username: "dynroot", password: SUPERUSER_PASSWORD },
				creation_statements: [],
			}),
		).toThrow("at least one creation statement is required");
		expect(() => dynamicMysql.validateConfig(dynamicConfig("db.example"))).not.toThrow();

		const rotationPg = new RotationPostgresEngine();
		expect(() => rotationPg.validateConfig({ connectionConfig: {} })).toThrow("connectionConfig.host is required");
		expect(() => rotationPg.validateConfig({ connectionConfig: { host: "db.example" } })).toThrow(
			"connectionConfig.database is required",
		);
		expect(() =>
			rotationPg.validateConfig({ connectionConfig: { host: "db.example", database: "app" } }),
		).toThrow("connectionConfig.admin_user is required");
		expect(() =>
			rotationPg.validateConfig({
				connectionConfig: { host: "db.example", database: "app", admin_user: "rotadmin" },
			}),
		).toThrow("connectionConfig.admin_password is required");
		expect(() => rotationPg.validateConfig({ connectionConfig: rotationConfig("db.example") })).not.toThrow();

		const rotationMysql = new RotationMySQLEngine();
		expect(() => rotationMysql.validateConfig({ connectionConfig: {} })).toThrow("connectionConfig.host is required");
		expect(() => rotationMysql.validateConfig({ connectionConfig: { host: "db.example" } })).toThrow(
			"connectionConfig.database is required",
		);
		expect(() =>
			rotationMysql.validateConfig({ connectionConfig: { host: "db.example", database: "app" } }),
		).toThrow("connectionConfig.admin_user is required");
		expect(() =>
			rotationMysql.validateConfig({
				connectionConfig: { host: "db.example", database: "app", admin_user: "rotadmin" },
			}),
		).toThrow("connectionConfig.admin_password is required");
		expect(() => rotationMysql.validateConfig({ connectionConfig: rotationConfig("db.example") })).not.toThrow();
	});
});

describe("postgres and mysql engine credential handling", () => {
	test("revocation runs the revocation statements", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "db.revoke.example");
		await EgressAllowlistService.grandfatherHost(seed.org.id, "mysql.revoke.example");

		// Dynamic Postgres: custom revocation statements render the leased username.
		await new DynamicPostgresEngine().revokeCredentials(
			dynamicConfig("db.revoke.example", { revocation_statements: [`DROP ROLE IF EXISTS "{{name}}"`] }),
			{ username: "envsync_custom_user" },
			seed.org.id,
		);
		expect(pgDials[pgDials.length - 1]!.queries).toEqual([`DROP ROLE IF EXISTS "envsync_custom_user"`]);

		// Without custom statements the engine reassigns and drops the role.
		await new DynamicPostgresEngine().revokeCredentials(
			dynamicConfig("db.revoke.example"),
			{ username: "envsync_default_user" },
			seed.org.id,
		);
		const defaultPgStatements = pgDials[pgDials.length - 1]!.queries;
		expect(defaultPgStatements[0]).toBe(`REASSIGN OWNED BY "envsync_default_user" TO "dynroot"`);
		expect(defaultPgStatements[1]).toBe(`DROP OWNED BY "envsync_default_user"`);
		expect(defaultPgStatements[2]).toBe(`DROP ROLE IF EXISTS "envsync_default_user"`);

		// No username, no dial and no role drop.
		await expect(
			new DynamicPostgresEngine().revokeCredentials(dynamicConfig("db.revoke.example"), {}, seed.org.id),
		).rejects.toThrow("revocation failed");

		// Dynamic MySQL: the same rules with the MySQL quoting style.
		await new DynamicMySQLEngine().revokeCredentials(
			{
				...dynamicConfig("mysql.revoke.example", { revocation_statements: [`DROP USER IF EXISTS '{{name}}'`] }),
				port: 3306,
			},
			{ username: "envsync_custom_user" },
			seed.org.id,
		);
		expect(mysqlDials[mysqlDials.length - 1]!.queries.map(parts => parts[0])).toEqual([
			`DROP USER IF EXISTS 'envsync_custom_user'`,
		]);

		await new DynamicMySQLEngine().revokeCredentials(
			{ ...dynamicConfig("mysql.revoke.example"), port: 3306 },
			{ username: "envsync_default_user" },
			seed.org.id,
		);
		expect(mysqlDials[mysqlDials.length - 1]!.queries.map(parts => parts[0])).toEqual([
			`DROP USER IF EXISTS 'envsync_default_user'@'%'`,
		]);

		await expect(
			new DynamicMySQLEngine().revokeCredentials(
				{ ...dynamicConfig("mysql.revoke.example"), port: 3306 },
				{},
				seed.org.id,
			),
		).rejects.toThrow("revocation failed");

		// Rotation engines parse the username out of the stored credential URL.
		await new RotationPostgresEngine().revokeCredential(
			{ connectionConfig: rotationConfig("db.revoke.example"), orgId: seed.org.id },
			"postgresql://envsync_rot_user:p%40ss@db.revoke.example:5432/app",
		);
		const rotationPgStatements = pgDials[pgDials.length - 1]!.queries;
		expect(rotationPgStatements[0]).toBe(`REASSIGN OWNED BY "envsync_rot_user" TO "rotadmin"`);
		expect(rotationPgStatements[1]).toBe(`DROP OWNED BY "envsync_rot_user"`);
		expect(rotationPgStatements[2]).toBe(`DROP ROLE IF EXISTS "envsync_rot_user"`);

		await new RotationMySQLEngine().revokeCredential(
			{ connectionConfig: { ...rotationConfig("mysql.revoke.example"), port: 3306 }, orgId: seed.org.id },
			"mysql://envsync_rot_user:p%40ss@mysql.revoke.example:3306/app",
		);
		const rotationMysqlStatements = mysqlDials[mysqlDials.length - 1]!.queries.map(parts => parts[0]);
		expect(rotationMysqlStatements[0]).toBe("DROP USER IF EXISTS `envsync_rot_user`@'%'");
		expect(rotationMysqlStatements[1]).toBe("FLUSH PRIVILEGES");

		// A credential without a username is refused before any dial.
		await expect(
			new RotationPostgresEngine().revokeCredential(
				{ connectionConfig: rotationConfig("db.revoke.example"), orgId: seed.org.id },
				"postgresql://@db.revoke.example:5432/app",
			),
		).rejects.toThrow("cannot extract username");
		await expect(
			new RotationMySQLEngine().revokeCredential(
				{ connectionConfig: { ...rotationConfig("mysql.revoke.example"), port: 3306 }, orgId: seed.org.id },
				"mysql://@mysql.revoke.example:3306/app",
			),
		).rejects.toThrow("cannot extract username");

		expect(pgDials.length).toBe(3);
		expect(mysqlDials.length).toBe(3);
	});

	test("no password in the engine result or the error string", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "db.secret.example");
		await EgressAllowlistService.grandfatherHost(seed.org.id, "mysql.secret.example");

		// The minted result carries the generated credential but never the
		// configured superuser password.
		const dynamicPg = new DynamicPostgresEngine();
		const pgMinted = await dynamicPg.generateCredentials(dynamicConfig("db.secret.example"), 900, seed.org.id);
		expect(JSON.stringify(pgMinted)).not.toContain(SUPERUSER_PASSWORD);

		const dynamicMysql = new DynamicMySQLEngine();
		const mysqlMinted = await dynamicMysql.generateCredentials(
			{ ...dynamicConfig("mysql.secret.example"), port: 3306 },
			900,
			seed.org.id,
		);
		expect(JSON.stringify(mysqlMinted)).not.toContain(SUPERUSER_PASSWORD);

		// Rotation results keep the password inside the credential string
		// only; the metadata carries no password at all.
		const rotationPg = new RotationPostgresEngine();
		const pgRotated = await rotationPg.generateCredential({
			connectionConfig: rotationConfig("db.secret.example"),
			orgId: seed.org.id,
		});
		const rotationPgPassword = passwordFromSql(pgDials[pgDials.length - 1]!.queries[0]!);
		expect(rotationPgPassword).not.toBe("");
		expect(JSON.stringify(pgRotated.metadata)).not.toContain(ADMIN_PASSWORD);
		expect(JSON.stringify(pgRotated.metadata)).not.toContain(rotationPgPassword);

		const rotationMysql = new RotationMySQLEngine();
		const mysqlRotated = await rotationMysql.generateCredential({
			connectionConfig: { ...rotationConfig("mysql.secret.example"), port: 3306 },
			orgId: seed.org.id,
		});
		const rotationMysqlPassword = String(mysqlDials[mysqlDials.length - 1]!.queries[0]![1] ?? "");
		expect(rotationMysqlPassword).not.toBe("");
		expect(JSON.stringify(mysqlRotated.metadata)).not.toContain(ADMIN_PASSWORD);
		expect(JSON.stringify(mysqlRotated.metadata)).not.toContain(rotationMysqlPassword);

		// A failed creation reports the driver error but no password: not
		// the configured one and not the one it was about to mint.
		pgQueryFails = true;
		try {
			await dynamicPg.generateCredentials(dynamicConfig("db.secret.example"), 900, seed.org.id);
			throw new Error("the failed creation must throw");
		} catch (error) {
			expect(String(error)).toContain("credential creation failed");
			expect(String(error)).not.toContain(SUPERUSER_PASSWORD);
			expect(String(error)).not.toContain(passwordFromSql(pgDials[pgDials.length - 1]!.queries[0]!));
		}

		mysqlQueryFails = true;
		try {
			await dynamicMysql.generateCredentials(
				{ ...dynamicConfig("mysql.secret.example"), port: 3306 },
				900,
				seed.org.id,
			);
			throw new Error("the failed creation must throw");
		} catch (error) {
			expect(String(error)).toContain("credential creation failed");
			expect(String(error)).not.toContain(SUPERUSER_PASSWORD);
			expect(String(error)).not.toContain(passwordFromSql(mysqlDials[mysqlDials.length - 1]!.queries[0]![0]!));
		}

		try {
			await rotationPg.generateCredential({
				connectionConfig: rotationConfig("db.secret.example"),
				orgId: seed.org.id,
			});
			throw new Error("the failed rotation must throw");
		} catch (error) {
			expect(String(error)).toContain("failed to generate credential");
			expect(String(error)).not.toContain(ADMIN_PASSWORD);
			expect(String(error)).not.toContain(passwordFromSql(pgDials[pgDials.length - 1]!.queries[0]!));
		}

		try {
			await rotationMysql.generateCredential({
				connectionConfig: { ...rotationConfig("mysql.secret.example"), port: 3306 },
				orgId: seed.org.id,
			});
			throw new Error("the failed rotation must throw");
		} catch (error) {
			expect(String(error)).toContain("failed to generate credential");
			expect(String(error)).not.toContain(ADMIN_PASSWORD);
			expect(String(error)).not.toContain(
				String(mysqlDials[mysqlDials.length - 1]!.queries[0]![1] ?? ""),
			);
		}

		// The revocation errors carry no password either.
		try {
			await dynamicPg.revokeCredentials(
				dynamicConfig("db.secret.example"),
				{ username: "envsync_user" },
				seed.org.id,
			);
			throw new Error("the failed revocation must throw");
		} catch (error) {
			expect(String(error)).toContain("revocation failed");
			expect(String(error)).not.toContain(SUPERUSER_PASSWORD);
		}

		try {
			await rotationMysql.revokeCredential(
				{ connectionConfig: { ...rotationConfig("mysql.secret.example"), port: 3306 }, orgId: seed.org.id },
				"mysql://envsync_user:p%40ss@mysql.secret.example:3306/app",
			);
			throw new Error("the failed revocation must throw");
		} catch (error) {
			expect(String(error)).toContain("failed to revoke credential");
			expect(String(error)).not.toContain(ADMIN_PASSWORD);
		}
	});
});
