import type { RotationEngine, EngineConfig, CredentialResult } from "./types";
import crypto from "node:crypto";
import { MongoClient, type MongoClientOptions } from "mongodb";

import { databaseTlsOptions } from "../database-tls";
import { assertEngineDialAllowed } from "../egress.service";

/**
 * MongoDB rotation engine.
 *
 * Creates a new MongoDB user with a random password via the auth database,
 * grants the required database roles, then drops the user after the
 * dual-credential window.
 *
 * Expected connectionConfig:
 *   host: string
 *   port: number (default 27017)
 *   database: string
 *   auth_database: string (default "admin")
 *   admin_user: string (admin user for user management)
 *   admin_password: string (admin password, encrypted at rest)
 *   roles: Array<{ role: string; db: string }> (roles to grant)
 *   ssl: boolean (optional; plaintext only when this is explicitly false)
 *   ca_pem: string (optional PEM bundle, the trust root when ssl is not false)
 */
export class MongoDBEngine implements RotationEngine {
	readonly engineType = "mongodb";

	validateConfig(config: EngineConfig): void {
		const { connectionConfig } = config;
		if (!connectionConfig.host || typeof connectionConfig.host !== "string") {
			throw new Error("MongoDBEngine: connectionConfig.host is required");
		}
		if (!connectionConfig.database || typeof connectionConfig.database !== "string") {
			throw new Error("MongoDBEngine: connectionConfig.database is required");
		}
		if (!connectionConfig.admin_user || typeof connectionConfig.admin_user !== "string") {
			throw new Error("MongoDBEngine: connectionConfig.admin_user is required");
		}
		if (!connectionConfig.admin_password || typeof connectionConfig.admin_password !== "string") {
			throw new Error("MongoDBEngine: connectionConfig.admin_password is required");
		}
	}

	async generateCredential(config: EngineConfig): Promise<CredentialResult> {
		this.validateConfig(config);

		const { connectionConfig } = config;
		connectionConfig.host = await assertEngineDialAllowed(config.orgId, connectionConfig.host);
		const username = `envsync_${crypto.randomBytes(8).toString("hex")}`;
		const password = crypto.randomBytes(32).toString("base64url");
		const port = (connectionConfig.port as number) || 27017;
		const authDatabase = (connectionConfig.auth_database as string) || "admin";
		const database = connectionConfig.database as string;
		const host = connectionConfig.host as string;

		const client = new MongoClient(`mongodb://${host}:${port}`, mongoClientOptions(connectionConfig, authDatabase));

		try {
			await client.connect();
			await client.db(authDatabase).command({
				createUser: username,
				pwd: password,
				roles: rolesForDatabase(connectionConfig, database),
			});

			const connectionString = `mongodb://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${host}:${port}/${database}?authSource=${encodeURIComponent(authDatabase)}`;

			return {
				credential: connectionString,
				metadata: {
					username,
					host,
					port,
					database,
					auth_database: authDatabase,
				},
			};
		} catch (error) {
			const message = error instanceof Error ? error.message : "Unknown error";
			throw new Error(`MongoDBEngine: failed to generate credential — ${message}`);
		} finally {
			await client.close();
		}
	}

	async revokeCredential(config: EngineConfig, credential: string): Promise<void> {
		const url = new URL(credential);
		const username = decodeURIComponent(url.username);

		if (!username) {
			throw new Error("MongoDBEngine: cannot extract username from credential");
		}

		const { connectionConfig } = config;
		connectionConfig.host = await assertEngineDialAllowed(config.orgId, connectionConfig.host);
		const port = (connectionConfig.port as number) || 27017;
		const authDatabase = (connectionConfig.auth_database as string) || "admin";
		const host = connectionConfig.host as string;

		const client = new MongoClient(`mongodb://${host}:${port}`, mongoClientOptions(connectionConfig, authDatabase));

		try {
			await client.connect();
			await client.db(authDatabase).command({ dropUser: username });
		} catch (error) {
			const message = error instanceof Error ? error.message : "Unknown error";
			throw new Error(`MongoDBEngine: failed to revoke credential — ${message}`);
		} finally {
			await client.close();
		}
	}
}

function mongoClientOptions(connectionConfig: Record<string, unknown>, authDatabase: string): MongoClientOptions {
	const tls = databaseTlsOptions(connectionConfig);
	return {
		auth: {
			username: connectionConfig.admin_user as string,
			password: connectionConfig.admin_password as string,
		},
		authSource: authDatabase,
		connectTimeoutMS: 10_000,
		serverSelectionTimeoutMS: 10_000,
		...(tls === false
			? { tls: false }
			: { tls: true, rejectUnauthorized: true, ...(tls.ca ? { ca: tls.ca } : {}) }),
	};
}

function rolesForDatabase(connectionConfig: Record<string, unknown>, database: string) {
	const roles = connectionConfig.roles;
	if (Array.isArray(roles) && roles.length > 0) {
		return roles;
	}
	return [{ role: "readWrite", db: database }];
}
