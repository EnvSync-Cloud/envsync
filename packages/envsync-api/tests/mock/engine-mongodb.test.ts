/**
 * MongoDB rotation engine with a mocked driver.
 *
 * Covers successful createUser, dropUser on revoke, and a server rejection
 * that never returns a minted URI. No test here opens a MongoDB socket.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";

import { MongoDBEngine } from "envsync-enterprise/services/rotation-engines/mongodb.engine.ts";
import { EgressAllowlistService } from "envsync-enterprise/services/egress.service.ts";

import { cleanupDB, seedOrg, type SeedOrgResult } from "../helpers/db";

const ADMIN_PASSWORD = "engine-admin-password-3e4f";
const CA_PEM = "-----BEGIN CERTIFICATE-----\nMIIengine-ca-pem\n-----END CERTIFICATE-----\n";

type MongoDial = {
	uri: string;
	options: Record<string, unknown>;
	commands: Record<string, unknown>[];
};

let realMongodb: unknown;
let mongoDials: MongoDial[];
let mongoCommandFails = false;
let mongoConnectFails = false;
let seed: SeedOrgResult;

function rotationConfig(host: string, overrides: Record<string, unknown> = {}) {
	return {
		host,
		port: 27017,
		database: "appdb",
		auth_database: "authdb",
		admin_user: "rotadmin",
		admin_password: ADMIN_PASSWORD,
		roles: [{ role: "readWrite", db: "appdb" }],
		...overrides,
	};
}

beforeAll(async () => {
	realMongodb = { ...((await import("mongodb")) as Record<string, unknown>) };
	mongoDials = [];

	class FakeMongoClient {
		uri: string;
		options: Record<string, unknown>;
		commands: Record<string, unknown>[] = [];

		constructor(uri: string, options: Record<string, unknown> = {}) {
			this.uri = uri;
			this.options = options;
			mongoDials.push(this as unknown as MongoDial);
		}

		async connect() {
			if (mongoConnectFails) {
				throw new Error("MongoServerError: connection refused");
			}
		}

		db(name: string) {
			return {
				command: async (cmd: Record<string, unknown>) => {
					this.commands.push({ ...cmd, __db: name });
					if (mongoCommandFails) {
						throw new Error("MongoServerError: not authorized on admin to execute command");
					}
					return { ok: 1 };
				},
			};
		}

		async close() {}
	}

	mock.module("mongodb", () => ({ MongoClient: FakeMongoClient }));
});

afterAll(() => {
	mock.module("mongodb", () => realMongodb as Record<string, unknown>);
});

beforeEach(async () => {
	mongoDials = [];
	mongoCommandFails = false;
	mongoConnectFails = false;
	await cleanupDB();
	seed = await seedOrg();
});

describe("mongodb rotation engine", () => {
	test("validateConfig names each missing field", () => {
		const engine = new MongoDBEngine();
		const connectionConfig = rotationConfig("mongo.internal");
		expect(() => engine.validateConfig({ connectionConfig })).not.toThrow();
		for (const key of ["host", "database", "admin_user", "admin_password"]) {
			const rest = { ...connectionConfig } as Record<string, unknown>;
			delete rest[key];
			expect(() => engine.validateConfig({ connectionConfig: rest })).toThrow(
				`connectionConfig.${key} is required`,
			);
		}
	});

	test("unlisted host is rejected before connect", async () => {
		const engine = new MongoDBEngine();
		await expect(
			engine.generateCredential({
				connectionConfig: rotationConfig("mongo.unlisted.example"),
				orgId: seed.org.id,
			}),
		).rejects.toThrow(/allowlist|not allowed/i);
		await expect(
			engine.revokeCredential(
				{ connectionConfig: rotationConfig("mongo.unlisted.example"), orgId: seed.org.id },
				"mongodb://envsync_user:placeholder@mongo.unlisted.example:27017/appdb?authSource=authdb",
			),
		).rejects.toThrow(/allowlist|not allowed/i);
		expect(mongoDials.length).toBe(0);
	});

	test("generateCredential creates a user and returns the minted URI", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "mongo.rotate.example");
		const engine = new MongoDBEngine();
		const result = await engine.generateCredential({
			connectionConfig: rotationConfig("mongo.rotate.example"),
			orgId: seed.org.id,
		});

		expect(result.metadata?.username).toStartWith("envsync_");
		expect(result.metadata?.port).toBe(27017);
		expect(result.metadata?.auth_database).toBe("authdb");
		expect(result.credential).toStartWith("mongodb://");
		expect(result.credential).toContain("@mongo.rotate.example:27017/appdb?authSource=authdb");
		expect(result.credential).toContain(encodeURIComponent(String(result.metadata?.username)));

		expect(mongoDials).toHaveLength(1);
		expect(mongoDials[0]!.uri).toBe("mongodb://mongo.rotate.example:27017");
		expect(mongoDials[0]!.options.auth).toEqual({
			username: "rotadmin",
			password: ADMIN_PASSWORD,
		});
		expect(mongoDials[0]!.options.authSource).toBe("authdb");
		expect(mongoDials[0]!.commands).toHaveLength(1);
		const create = mongoDials[0]!.commands[0]!;
		expect(create.createUser).toBe(result.metadata?.username);
		expect(typeof create.pwd).toBe("string");
		expect(String(create.pwd).length).toBeGreaterThan(10);
		expect(create.roles).toEqual([{ role: "readWrite", db: "appdb" }]);
		expect(create.__db).toBe("authdb");
	});

	test("generateCredential defaults port, auth database, and roles", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "mongo.defaults.example");
		const engine = new MongoDBEngine();
		const result = await engine.generateCredential({
			connectionConfig: {
				host: "mongo.defaults.example",
				database: "appdb",
				admin_user: "rotadmin",
				admin_password: ADMIN_PASSWORD,
			},
			orgId: seed.org.id,
		});

		expect(result.metadata?.port).toBe(27017);
		expect(result.metadata?.auth_database).toBe("admin");
		expect(result.credential).toContain("@mongo.defaults.example:27017/appdb?authSource=admin");
		expect(mongoDials[0]!.commands[0]!.roles).toEqual([{ role: "readWrite", db: "appdb" }]);
		expect(mongoDials[0]!.commands[0]!.__db).toBe("admin");
	});

	test("generateCredential verifies TLS by default and honors explicit plaintext", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "mongo.tls.example");
		const engine = new MongoDBEngine();

		await engine.generateCredential({
			connectionConfig: rotationConfig("mongo.tls.example", { ssl: true, ca_pem: CA_PEM }),
			orgId: seed.org.id,
		});
		expect(mongoDials[0]!.options.tls).toBe(true);
		expect(mongoDials[0]!.options.rejectUnauthorized).toBe(true);
		expect(mongoDials[0]!.options.ca).toBe(CA_PEM);

		await engine.generateCredential({
			connectionConfig: rotationConfig("mongo.tls.example"),
			orgId: seed.org.id,
		});
		expect(mongoDials[1]!.options.tls).toBe(true);
		expect(mongoDials[1]!.options.rejectUnauthorized).toBe(true);

		await engine.generateCredential({
			connectionConfig: rotationConfig("mongo.tls.example", { ssl: false }),
			orgId: seed.org.id,
		});
		expect(mongoDials[2]!.options.tls).toBe(false);
	});

	test("generateCredential fails loudly and does not return a fake URI", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "mongo.fail.example");
		mongoCommandFails = true;
		const engine = new MongoDBEngine();

		let thrown: unknown = null;
		try {
			await engine.generateCredential({
				connectionConfig: rotationConfig("mongo.fail.example"),
				orgId: seed.org.id,
			});
		} catch (error) {
			thrown = error;
		}

		expect(thrown).toBeInstanceOf(Error);
		const text = (thrown as Error).message;
		expect(text).toContain("failed to generate credential");
		expect(text).toContain("not authorized");
		expect(text).not.toContain("mongodb://envsync_");
		expect(mongoDials[0]!.commands[0]!.createUser).toStartWith("envsync_");
	});

	test("generateCredential wraps a connection failure without minting a URI", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "mongo.down.example");
		mongoConnectFails = true;
		const engine = new MongoDBEngine();

		await expect(
			engine.generateCredential({
				connectionConfig: rotationConfig("mongo.down.example"),
				orgId: seed.org.id,
			}),
		).rejects.toThrow("failed to generate credential");
		expect(mongoDials).toHaveLength(1);
		expect(mongoDials[0]!.commands).toEqual([]);
	});

	test("revokeCredential drops the previous user", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "mongo.rotate.example");
		const engine = new MongoDBEngine();
		const { credential, metadata } = await engine.generateCredential({
			connectionConfig: rotationConfig("mongo.rotate.example"),
			orgId: seed.org.id,
		});
		mongoDials = [];

		await engine.revokeCredential(
			{ connectionConfig: rotationConfig("mongo.rotate.example"), orgId: seed.org.id },
			credential,
		);

		expect(mongoDials).toHaveLength(1);
		expect(mongoDials[0]!.commands).toEqual([
			{ dropUser: metadata?.username, __db: "authdb" },
		]);
	});

	test("revokeCredential rejects a credential with no username", async () => {
		const engine = new MongoDBEngine();
		await expect(
			engine.revokeCredential(
				{ connectionConfig: rotationConfig("mongo.rotate.example"), orgId: seed.org.id },
				"mongodb://:placeholder@mongo.rotate.example/appdb",
			),
		).rejects.toThrow("cannot extract username from credential");
		expect(mongoDials.length).toBe(0);
	});

	test("revokeCredential wraps a failed dropUser", async () => {
		await EgressAllowlistService.grandfatherHost(seed.org.id, "mongo.rotate.example");
		mongoCommandFails = true;
		const engine = new MongoDBEngine();
		await expect(
			engine.revokeCredential(
				{ connectionConfig: rotationConfig("mongo.rotate.example"), orgId: seed.org.id },
				"mongodb://envsync_olduser:placeholder@mongo.rotate.example:27017/appdb?authSource=authdb",
			),
		).rejects.toThrow("failed to revoke credential");
	});
});
