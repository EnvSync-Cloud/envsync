import mysql from "mysql2/promise";
import infoLogs, { LogTypes } from "envsync-api/ports/logger";

import type { CredentialResult, DynamicSecretEngineInterface, TemplateVars } from "./base";
import { generatePassword, generateUsername, applyTemplate } from "./base";
import { databaseTlsOptions } from "../database-tls";
import { assertEngineDialAllowed } from "../egress.service";

interface MysqlConfig {
	host: string;
	port: number;
	database: string;
	superuser: { username: string; password: string };
	creation_statements: string[];
	revocation_statements?: string[];
	default_ttl_seconds: number;
	max_ttl_seconds: number;
	/** Plaintext only when this is explicitly false. */
	ssl?: boolean;
	/** PEM bundle used as the trust root when `ssl` is not false. */
	ca_pem?: string;
}

/**
 * Dynamic-secret engine for MySQL / MariaDB.
 *
 * Creates temporary database users with the configured grants whose
 * lifecycle is tied to the lease TTL.
 */
export class MySQLEngine implements DynamicSecretEngineInterface {
	readonly engineType = "mysql";

	validateConfig(config: Record<string, unknown>): void {
		const c = config as unknown as MysqlConfig;
		if (!c.host) throw new Error("MySQLEngine: host is required");
		if (!c.database) throw new Error("MySQLEngine: database is required");
		if (!c.superuser?.username) throw new Error("MySQLEngine: superuser.username is required");
		if (!c.superuser?.password) throw new Error("MySQLEngine: superuser.password is required");
		if (!Array.isArray(c.creation_statements) || c.creation_statements.length === 0) {
			throw new Error("MySQLEngine: at least one creation statement is required");
		}
	}

	/**
	 * Create a mysql2 connection as the configured superuser. TLS is used
	 * unless `ssl` is explicitly false, and the server certificate is verified.
	 */
	private async createSuperuserConnection(config: MysqlConfig): Promise<mysql.Connection> {
		return mysql.createConnection({
			host: config.host,
			port: config.port ?? 3306,
			database: config.database,
			user: config.superuser.username,
			password: config.superuser.password,
			connectTimeout: 10_000,
			ssl: databaseTlsOptions(config) || undefined,
		});
	}

	async generateCredentials(
		config: Record<string, unknown>,
		ttlSeconds: number,
		orgId?: string,
	): Promise<CredentialResult> {
		const c = config as unknown as MysqlConfig;
		this.validateConfig(config);
		// No dial and no role for a host that is not on the org's allowlist.
		c.host = await assertEngineDialAllowed(orgId, c.host);

		const username = generateUsername("envsync");
		const password = generatePassword(32);
		const expiration = new Date(Date.now() + ttlSeconds * 1000).toISOString();

		const vars: TemplateVars = {
			name: username,
			password,
			expiration,
			database: c.database,
		};

		const connection = await this.createSuperuserConnection(c);
		try {
			for (const stmt of c.creation_statements) {
				const rendered = applyTemplate(stmt, vars);
				await connection.execute(rendered);
			}

			infoLogs(
				`MySQLEngine: created user ${username} on ${c.host}:${c.port ?? 3306}/${c.database}`,
				LogTypes.LOGS,
				"DynamicSecretEngine:MySQL",
			);
		} catch (err) {
			const message = err instanceof Error ? err.message : "unknown error";
			infoLogs(
				`MySQLEngine: failed to create user ${username}: ${message}`,
				LogTypes.ERROR,
				"DynamicSecretEngine:MySQL",
			);
			throw new Error(`MySQLEngine: credential creation failed: ${message}`);
		} finally {
			await connection.end();
		}

		return {
			username,
			password,
			host: c.host,
			port: c.port ?? 3306,
			database: c.database,
			connection_string: `mysql://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${c.host}:${c.port ?? 3306}/${c.database}`,
		};
	}

	async revokeCredentials(
		config: Record<string, unknown>,
		credentialData: Record<string, unknown>,
		orgId?: string,
	): Promise<void> {
		const c = config as unknown as MysqlConfig;
		const username = typeof credentialData.username === "string" ? credentialData.username : "";

		if (!username) {
			infoLogs("MySQLEngine: revocation failed", LogTypes.ERROR, "DynamicSecretEngine:MySQL");
			throw new Error("MySQLEngine: revocation failed");
		}
		c.host = await assertEngineDialAllowed(orgId, c.host);

		const quoteLiteral = (value: string) => `'${value.replace(/'/g, "''")}'`;
		const vars: TemplateVars = {
			name: username,
			password: "",
			expiration: "",
			database: c.database,
		};

		let connection: mysql.Connection | undefined;
		try {
			connection = await this.createSuperuserConnection(c);

			const revocationStmts = c.revocation_statements?.length
				? c.revocation_statements.map(stmt => applyTemplate(stmt, vars))
				: [`DROP USER IF EXISTS ${quoteLiteral(username)}@'%'`];

			for (const rendered of revocationStmts) {
				await connection.execute(rendered);
			}

			infoLogs(
				`MySQLEngine: revoked user ${username} on ${c.host}:${c.port ?? 3306}/${c.database}`,
				LogTypes.LOGS,
				"DynamicSecretEngine:MySQL",
			);
		} catch {
			infoLogs("MySQLEngine: revocation failed", LogTypes.ERROR, "DynamicSecretEngine:MySQL");
			throw new Error("MySQLEngine: revocation failed");
		} finally {
			if (connection) await connection.end();
		}
	}
}
