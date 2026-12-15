import { Client } from "pg";
import infoLogs, { LogTypes } from "envsync-api/ports/logger";

import type { CredentialResult, DynamicSecretEngineInterface, TemplateVars } from "./base";
import { generatePassword, generateUsername, applyTemplate } from "./base";
import { databaseTlsOptions } from "../database-tls";
import { assertEngineDialAllowed } from "../egress.service";

interface PostgresConfig {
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
 * Dynamic-secret engine for PostgreSQL.
 *
 * Creates temporary database users with LOGIN privileges whose password
 * expires after the lease TTL. Uses template-based SQL statements so that
 * operators can customise grants per engine instance.
 */
export class PostgresEngine implements DynamicSecretEngineInterface {
	readonly engineType = "postgres";

	validateConfig(config: Record<string, unknown>): void {
		const c = config as unknown as PostgresConfig;
		if (!c.host) throw new Error("PostgresEngine: host is required");
		if (!c.database) throw new Error("PostgresEngine: database is required");
		if (!c.superuser?.username) throw new Error("PostgresEngine: superuser.username is required");
		if (!c.superuser?.password) throw new Error("PostgresEngine: superuser.password is required");
		if (!Array.isArray(c.creation_statements) || c.creation_statements.length === 0) {
			throw new Error("PostgresEngine: at least one creation statement is required");
		}
	}

	/**
	 * Create a pg Client connected as the configured superuser. TLS is used
	 * unless `ssl` is explicitly false, and the server certificate is verified.
	 */
	private createSuperuserClient(config: PostgresConfig): Client {
		return new Client({
			host: config.host,
			port: config.port ?? 5432,
			database: config.database,
			user: config.superuser.username,
			password: config.superuser.password,
			connectionTimeoutMillis: 10_000,
			ssl: databaseTlsOptions(config) || false,
		});
	}

	async generateCredentials(
		config: Record<string, unknown>,
		ttlSeconds: number,
		orgId?: string,
	): Promise<CredentialResult> {
		const c = config as unknown as PostgresConfig;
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

		const client = this.createSuperuserClient(c);
		try {
			await client.connect();

			for (const stmt of c.creation_statements) {
				const rendered = applyTemplate(stmt, vars);
				await client.query(rendered);
			}

			infoLogs(
				`PostgresEngine: created user ${username} on ${c.host}:${c.port ?? 5432}/${c.database}`,
				LogTypes.LOGS,
				"DynamicSecretEngine:Postgres",
			);
		} catch (err) {
			const message = err instanceof Error ? err.message : "unknown error";
			infoLogs(
				`PostgresEngine: failed to create user ${username}: ${message}`,
				LogTypes.ERROR,
				"DynamicSecretEngine:Postgres",
			);
			throw new Error(`PostgresEngine: credential creation failed: ${message}`);
		} finally {
			await client.end();
		}

		return {
			username,
			password,
			host: c.host,
			port: c.port ?? 5432,
			database: c.database,
			connection_string: `postgresql://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${c.host}:${c.port ?? 5432}/${c.database}`,
		};
	}

	async revokeCredentials(
		config: Record<string, unknown>,
		credentialData: Record<string, unknown>,
		orgId?: string,
	): Promise<void> {
		const c = config as unknown as PostgresConfig;
		const username = typeof credentialData.username === "string" ? credentialData.username : "";

		if (!username) {
			infoLogs("PostgresEngine: revocation failed", LogTypes.ERROR, "DynamicSecretEngine:Postgres");
			throw new Error("PostgresEngine: revocation failed");
		}
		c.host = await assertEngineDialAllowed(orgId, c.host);

		const quoteIdent = (value: string) => `"${value.replace(/"/g, '""')}"`;
		const vars: TemplateVars = {
			name: username,
			password: "",
			expiration: "",
			database: c.database,
		};

		const client = this.createSuperuserClient(c);
		try {
			await client.connect();

			const revocationStmts = c.revocation_statements?.length
				? c.revocation_statements.map(stmt => applyTemplate(stmt, vars))
				: [
						`REASSIGN OWNED BY ${quoteIdent(username)} TO ${quoteIdent(c.superuser.username)}`,
						`DROP OWNED BY ${quoteIdent(username)}`,
						`DROP ROLE IF EXISTS ${quoteIdent(username)}`,
					];

			for (const rendered of revocationStmts) {
				await client.query(rendered);
			}

			infoLogs(
				`PostgresEngine: revoked user ${username} on ${c.host}:${c.port ?? 5432}/${c.database}`,
				LogTypes.LOGS,
				"DynamicSecretEngine:Postgres",
			);
		} catch {
			infoLogs("PostgresEngine: revocation failed", LogTypes.ERROR, "DynamicSecretEngine:Postgres");
			throw new Error("PostgresEngine: revocation failed");
		} finally {
			await client.end();
		}
	}
}
