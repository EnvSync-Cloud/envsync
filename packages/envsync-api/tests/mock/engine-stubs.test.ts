/**
 * Stub rotation and dynamic-secret engines (TP-9).
 *
 * Test-only: the engine sources under test are stubs and stay stubs. This file
 * proves that they reject bad config before any dial, that the dynamic aws-iam
 * and azure-sp engines still throw instead of minting credentials, and that
 * nothing here opens a network connection. Every dial entry point is armed with
 * a tripwire that fails the test if it is ever called.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

import {
	CreateAccessKeyCommand,
	IAMClient,
	ListAccessKeysCommand,
	UpdateAccessKeyCommand,
} from "@aws-sdk/client-iam";

import { AwsIamEngine as DynamicAwsIamEngine } from "envsync-enterprise/services/dynamic-secret-engines/aws-iam.ts";
import { AzureSpEngine as DynamicAzureSpEngine } from "envsync-enterprise/services/dynamic-secret-engines/azure-sp.ts";
import { AwsIamEngine } from "envsync-enterprise/services/rotation-engines/aws-iam.engine.ts";
import { AwsMysqlEngine } from "envsync-enterprise/services/rotation-engines/aws-mysql.engine.ts";
import { AwsPostgresEngine } from "envsync-enterprise/services/rotation-engines/aws-postgres.engine.ts";
import { MongoDBEngine } from "envsync-enterprise/services/rotation-engines/mongodb.engine.ts";

/**
 * Plaintext values seeded into every config under test. A throw text that leaks
 * any of them would leak a credential.
 */
const SECRET_LITERALS = [
	"stub-admin-password-plaintext",
	"stub-secret-access-key-plaintext",
	"stub-new-secret-access-key-plaintext",
	"stub-dynamic-secret-plaintext",
	"stub-azure-client-secret-plaintext",
];

function expectNoCredential(text: string) {
	for (const secret of SECRET_LITERALS) {
		expect(text).not.toContain(secret);
	}
}

/** Every dial entry point is replaced by this bomb. */
let dials = 0;
const dialRestorers: Array<() => void> = [];

function armDialBomb(target: object, key: string, label: string) {
	const holder = target as Record<string, unknown>;
	const original = holder[key];
	holder[key] = () => {
		dials += 1;
		throw new Error(`engine-stubs: unexpected network dial via ${label}`);
	};
	dialRestorers.push(() => {
		holder[key] = original;
	});
}

/**
 * IAMClient#send is the aws-iam engine's dial boundary. It is replaced by an
 * in-memory responder: a call with no scripted response fails the test, and
 * nothing ever leaves the process.
 */
type IamResponder = (command: unknown) => unknown;
let iamResponder: IamResponder | null = null;
const iamCalls: string[] = [];

const iamProto = IAMClient.prototype as unknown as {
	send?: (command: unknown) => Promise<unknown>;
	destroy?: () => void;
};
const originalIamSend = iamProto.send;
const originalIamDestroy = iamProto.destroy;

beforeAll(() => {
	armDialBomb(globalThis, "fetch", "fetch");
	armDialBomb(net, "connect", "net.connect");
	armDialBomb(net, "createConnection", "net.createConnection");
	armDialBomb(net.Socket.prototype, "connect", "net.Socket#connect");
	armDialBomb(tls, "connect", "tls.connect");
	armDialBomb(http, "request", "http.request");
	armDialBomb(https, "request", "https.request");
	if (typeof globalThis.WebSocket === "function") {
		armDialBomb(globalThis, "WebSocket", "WebSocket");
	}

	iamProto.send = async (command: unknown) => {
		const name = (command as { constructor: { name: string } }).constructor.name;
		iamCalls.push(name);
		if (iamResponder === null) {
			dials += 1;
			throw new Error(`engine-stubs: unexpected network dial via IAMClient#send (${name})`);
		}
		return iamResponder(command);
	};
	iamProto.destroy = () => {};
});

afterAll(() => {
	iamProto.send = originalIamSend;
	iamProto.destroy = originalIamDestroy;
	for (const restore of dialRestorers) {
		restore();
	}
});

beforeEach(() => {
	iamResponder = null;
	iamCalls.length = 0;
});

afterEach(() => {
	expect(dials).toBe(0);
});

describe("stub engine rejection paths", () => {
	test("stub engines reject a missing host before any dial", async () => {
		const missingHost = { connectionConfig: {} };
		const engines = [new MongoDBEngine(), new AwsMysqlEngine(), new AwsPostgresEngine()];

		// Every stub with a host field rejects the missing host up front.
		for (const engine of engines) {
			expect(() => engine.validateConfig(missingHost)).toThrow("connectionConfig.host is required");
		}

		for (const engine of engines) {
			try {
				await engine.generateCredential(missingHost);
				expect.unreachable(`${engine.engineType} generated a credential without a host`);
			} catch (error) {
				const text = error instanceof Error ? error.message : String(error);
				// MongoDBEngine validates before minting; the other stubs stay unimplemented.
				expect(
					text.includes("connectionConfig.host is required") || text.includes("is not implemented"),
				).toBe(true);
				expectNoCredential(text);
			}
		}

		// The rejection happened before any dial, scripted or not.
		expect(iamCalls).toEqual([]);
		expect(dials).toBe(0);
	});

	test("aws-iam and azure-sp still throw", async () => {
		const dynamicAwsIam = new DynamicAwsIamEngine();
		const dynamicAzureSp = new DynamicAzureSpEngine();

		let awsError: unknown = null;
		try {
			await dynamicAwsIam.generateCredentials(DYNAMIC_AWS_IAM_CONFIG, 900);
		} catch (error) {
			awsError = error;
		}
		let azureError: unknown = null;
		try {
			await dynamicAzureSp.generateCredentials(DYNAMIC_AZURE_SP_CONFIG, 900);
		} catch (error) {
			azureError = error;
		}

		expect(awsError).toBeInstanceOf(Error);
		expect(azureError).toBeInstanceOf(Error);
		expect((awsError as Error).message).toContain("aws-iam dynamic secret engine is not implemented");
		expect((azureError as Error).message).toContain("azure-sp dynamic secret engine is not implemented");
		expectNoCredential((awsError as Error).message);
		expectNoCredential((azureError as Error).message);
		expect(iamCalls).toEqual([]);
	});

	test("the dial tripwire fails the test when a dial function is called", () => {
		const before = dials;
		expect(() => (globalThis.fetch as (input: string) => unknown)("https://example.invalid")).toThrow(
			"unexpected network dial via fetch",
		);
		expect(() => net.connect(27017, "mongo.stub.internal")).toThrow("unexpected network dial via net.connect");
		expect(dials).toBe(before + 2);
		dials = before;
	});
});

describe("mongodb rotation engine stub", () => {
	const config = {
		connectionConfig: {
			host: "mongo.stub.internal",
			port: 27018,
			database: "appdb",
			auth_database: "authdb",
			admin_user: "stub-admin",
			admin_password: "stub-admin-password-plaintext",
			roles: [{ role: "readWrite", db: "appdb" }],
		},
	};

	test("validateConfig names each missing field", () => {
		const engine = new MongoDBEngine();
		expect(() => engine.validateConfig(config)).not.toThrow();
		for (const key of ["host", "database", "admin_user", "admin_password"]) {
			const connectionConfig = { ...config.connectionConfig } as Record<string, unknown>;
			delete connectionConfig[key];
			expect(() => engine.validateConfig({ connectionConfig })).toThrow(
				`connectionConfig.${key} is required`,
			);
		}
		expect(() => engine.validateConfig({ connectionConfig: { ...config.connectionConfig, host: 42 } })).toThrow(
			"connectionConfig.host is required",
		);
	});

	test("generateCredential mints a connection URI without dialing", async () => {
		const engine = new MongoDBEngine();
		const result = await engine.generateCredential(config);
		expect(result.credential).toStartWith("mongodb://");
		expect(result.credential).toContain("@mongo.stub.internal:27018/appdb?authSource=authdb");
		expect(result.metadata?.username).toStartWith("envsync_");
		expect(result.metadata?.port).toBe(27018);
		expect(result.metadata?.auth_database).toBe("authdb");
	});

	test("generateCredential falls back to the default port and auth database", async () => {
		const engine = new MongoDBEngine();
		const result = await engine.generateCredential({
			connectionConfig: {
				host: "mongo.stub.internal",
				database: "appdb",
				admin_user: "stub-admin",
				admin_password: "stub-admin-password-plaintext",
			},
		});
		expect(result.credential).toContain("@mongo.stub.internal:27017/appdb?authSource=admin");
		expect(result.metadata?.port).toBe(27017);
		expect(result.metadata?.auth_database).toBe("admin");
	});

	test("revokeCredential drops the minted user without dialing", async () => {
		const engine = new MongoDBEngine();
		const { credential } = await engine.generateCredential(config);
		await expect(engine.revokeCredential(config, credential)).resolves.toBeUndefined();
	});

	test("revokeCredential rejects a credential with no username", async () => {
		const engine = new MongoDBEngine();
		try {
			await engine.revokeCredential(config, "mongodb://:stub-admin-password-plaintext@mongo.stub.internal/appdb");
			expect.unreachable("revokeCredential accepted a credential with no username");
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error);
			expect(text).toContain("cannot extract username from credential");
			expectNoCredential(text);
		}
	});
});

describe("aws-iam rotation engine", () => {
	const config = {
		connectionConfig: {
			iam_user: "stub-rotation-user",
			region: "us-east-1",
			access_key_id: "AKIASTUBKEYID00",
			secret_access_key: "stub-secret-access-key-plaintext",
		},
	};
	const credential = JSON.stringify({
		access_key_id: "AKIASTUBOLDKEY",
		secret_access_key: "stub-new-secret-access-key-plaintext",
	});

	test("validateConfig names each missing field", () => {
		const engine = new AwsIamEngine();
		expect(() => engine.validateConfig(config)).not.toThrow();
		for (const key of ["iam_user", "region", "access_key_id", "secret_access_key"]) {
			const connectionConfig = { ...config.connectionConfig } as Record<string, unknown>;
			delete connectionConfig[key];
			try {
				engine.validateConfig({ connectionConfig });
				expect.unreachable(`validateConfig accepted a config without ${key}`);
			} catch (error) {
				const text = error instanceof Error ? error.message : String(error);
				expect(text).toContain(`connectionConfig.${key} is required`);
				expectNoCredential(text);
			}
		}
	});

	test("generateCredential mints a new access key over the scripted client", async () => {
		const engine = new AwsIamEngine();
		iamResponder = command => {
			if (command instanceof ListAccessKeysCommand) {
				expect(command.input).toEqual({ UserName: "stub-rotation-user" });
				return {
					AccessKeyMetadata: [
						{ AccessKeyId: "AKIASTUBOLDKEY", Status: "Inactive" },
						{ AccessKeyId: "AKIASTUBACTIVE", Status: "Active" },
					],
				};
			}
			if (command instanceof CreateAccessKeyCommand) {
				return {
					AccessKey: {
						AccessKeyId: "AKIASTUBNEWKEY",
						SecretAccessKey: "stub-new-secret-access-key-plaintext",
					},
				};
			}
			return expect.unreachable(`unexpected command ${command}`);
		};

		const result = await engine.generateCredential(config);
		expect(JSON.parse(result.credential)).toEqual({
			access_key_id: "AKIASTUBNEWKEY",
			secret_access_key: "stub-new-secret-access-key-plaintext",
		});
		expect(result.metadata).toEqual({
			iam_user: "stub-rotation-user",
			access_key_id: "AKIASTUBNEWKEY",
		});
		expect(iamCalls).toEqual(["ListAccessKeysCommand", "CreateAccessKeyCommand"]);
	});

	test("generateCredential refuses a third active key before creating one", async () => {
		const engine = new AwsIamEngine();
		iamResponder = command => {
			if (command instanceof ListAccessKeysCommand) {
				return {
					AccessKeyMetadata: [
						{ AccessKeyId: "AKIASTUBONE", Status: "Active" },
						{ AccessKeyId: "AKIASTUBTWO", Status: "Active" },
					],
				};
			}
			return expect.unreachable(`unexpected command ${command}`);
		};

		try {
			await engine.generateCredential(config);
			expect.unreachable("generateCredential minted a third active key");
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error);
			expect(text).toContain("already has 2 active access keys");
			expectNoCredential(text);
		}
		expect(iamCalls).toEqual(["ListAccessKeysCommand"]);
	});

	test("generateCredential rejects incomplete access key data", async () => {
		const engine = new AwsIamEngine();
		iamResponder = command => {
			if (command instanceof ListAccessKeysCommand) {
				return { AccessKeyMetadata: [] };
			}
			if (command instanceof CreateAccessKeyCommand) {
				return { AccessKey: { AccessKeyId: "AKIASTUBNEWKEY" } };
			}
			return expect.unreachable(`unexpected command ${command}`);
		};

		try {
			await engine.generateCredential(config);
			expect.unreachable("generateCredential accepted incomplete access key data");
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error);
			expect(text).toContain("AWS returned incomplete access key data");
			expectNoCredential(text);
		}
	});

	test("generateCredential wraps a failed client call without leaking credentials", async () => {
		const engine = new AwsIamEngine();
		iamResponder = () => {
			throw new Error("IAM is throttling stubs");
		};

		try {
			await engine.generateCredential(config);
			expect.unreachable("generateCredential accepted a failed client call");
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error);
			expect(text).toContain("failed to generate credential");
			expect(text).toContain("IAM is throttling stubs");
			expectNoCredential(text);
		}
	});

	test("revokeCredential deactivates the old key over the scripted client", async () => {
		const engine = new AwsIamEngine();
		iamResponder = command => {
			if (command instanceof ListAccessKeysCommand || !(command instanceof UpdateAccessKeyCommand)) {
				return expect.unreachable("revokeCredential should only update keys");
			}
			expect(command.input).toEqual({
				UserName: "stub-rotation-user",
				AccessKeyId: "AKIASTUBOLDKEY",
				Status: "Inactive",
			});
			return {};
		};

		await expect(engine.revokeCredential(config, credential)).resolves.toBeUndefined();
		expect(iamCalls).toEqual(["UpdateAccessKeyCommand"]);
	});

	test("revokeCredential rejects a credential with no access_key_id", async () => {
		const engine = new AwsIamEngine();
		try {
			await engine.revokeCredential(config, JSON.stringify({ secret_access_key: SECRET_LITERALS[2] }));
			expect.unreachable("revokeCredential accepted a credential with no access_key_id");
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error);
			expect(text).toContain("cannot extract access_key_id from credential");
			expectNoCredential(text);
		}
		expect(iamCalls).toEqual([]);
	});

	test("revokeCredential wraps a failed client call without leaking credentials", async () => {
		const engine = new AwsIamEngine();
		iamResponder = () => {
			throw new Error("IAM is throttling stubs");
		};

		try {
			await engine.revokeCredential(config, credential);
			expect.unreachable("revokeCredential accepted a failed client call");
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error);
			expect(text).toContain("failed to revoke credential");
			expect(text).toContain("IAM is throttling stubs");
			expectNoCredential(text);
		}
	});
});

const DYNAMIC_AWS_IAM_CONFIG = {
	access_key_id: "AKIASTUBDYNAMIC",
	secret_access_key: "stub-dynamic-secret-plaintext",
	region: "us-east-1",
	iam_policy: JSON.stringify({ Version: "2012-10-17", Statement: [] }),
	default_ttl_seconds: 900,
	max_ttl_seconds: 3600,
};

const DYNAMIC_AZURE_SP_CONFIG = {
	tenant_id: "stub-tenant",
	client_id: "stub-client-id",
	client_secret: "stub-azure-client-secret-plaintext",
	subscription_id: "stub-subscription",
	roles: ["Contributor"],
	default_ttl_seconds: 900,
	max_ttl_seconds: 3600,
};

describe("dynamic aws-iam and azure-sp stubs", () => {
	test("aws-iam validateConfig names each missing field", () => {
		const engine = new DynamicAwsIamEngine();
		expect(() => engine.validateConfig(DYNAMIC_AWS_IAM_CONFIG)).not.toThrow();
		for (const key of ["access_key_id", "secret_access_key", "region", "iam_policy"]) {
			const rest = { ...DYNAMIC_AWS_IAM_CONFIG } as Record<string, unknown>;
			delete rest[key];
			try {
				engine.validateConfig(rest);
				expect.unreachable(`validateConfig accepted a config without ${key}`);
			} catch (error) {
				const text = error instanceof Error ? error.message : String(error);
				expect(text).toContain(`${key} is required`);
				expectNoCredential(text);
			}
		}
		try {
			engine.validateConfig({ ...DYNAMIC_AWS_IAM_CONFIG, iam_policy: "{not json" });
			expect.unreachable("validateConfig accepted a policy that is not JSON");
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error);
			expect(text).toContain("iam_policy must be valid JSON");
			expectNoCredential(text);
		}
	});

	test("azure-sp validateConfig names each missing field", () => {
		const engine = new DynamicAzureSpEngine();
		expect(() => engine.validateConfig(DYNAMIC_AZURE_SP_CONFIG)).not.toThrow();
		for (const key of ["tenant_id", "client_id", "client_secret", "subscription_id"]) {
			const rest = { ...DYNAMIC_AZURE_SP_CONFIG } as Record<string, unknown>;
			delete rest[key];
			try {
				engine.validateConfig(rest);
				expect.unreachable(`validateConfig accepted a config without ${key}`);
			} catch (error) {
				const text = error instanceof Error ? error.message : String(error);
				expect(text).toContain(`${key} is required`);
				expectNoCredential(text);
			}
		}
		for (const roles of [[], "Contributor"]) {
			try {
				engine.validateConfig({ ...DYNAMIC_AZURE_SP_CONFIG, roles });
				expect.unreachable("validateConfig accepted a config without roles");
			} catch (error) {
				const text = error instanceof Error ? error.message : String(error);
				expect(text).toContain("at least one role is required");
				expectNoCredential(text);
			}
		}
	});

	test("aws-iam revokeCredentials skips and revokes without dialing", async () => {
		const engine = new DynamicAwsIamEngine();
		await expect(
			engine.revokeCredentials(DYNAMIC_AWS_IAM_CONFIG, { note: "nothing to revoke" }),
		).resolves.toBeUndefined();
		await expect(
			engine.revokeCredentials(DYNAMIC_AWS_IAM_CONFIG, { access_key_id: "AKIASTUBDYNAMIC" }),
		).resolves.toBeUndefined();
	});

	test("azure-sp revokeCredentials skips and revokes without dialing", async () => {
		const engine = new DynamicAzureSpEngine();
		await expect(
			engine.revokeCredentials(DYNAMIC_AZURE_SP_CONFIG, { note: "nothing to revoke" }),
		).resolves.toBeUndefined();
		await expect(
			engine.revokeCredentials(DYNAMIC_AZURE_SP_CONFIG, { client_id: "stub-client-id" }),
		).resolves.toBeUndefined();
	});
});
