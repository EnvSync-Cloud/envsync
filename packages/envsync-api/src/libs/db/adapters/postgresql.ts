import { Kysely, PostgresDialect } from "kysely";
import { Client, Pool } from "pg";

import { KyselyLogger } from "@/libs/db/KyselyLogger";
import infoLogs, { LogTypes } from "@/libs/logger";
import type { Database } from "@/types/db";
import { config } from "@/utils/env";

export type PostgresPoolConfig = {
	max: number;
	min: number;
	application_name: string;
	statement_timeout?: number;
	idle_in_transaction_session_timeout?: number;
};

function readPositiveInt(value: string | undefined, fallback: number): number {
	if (value == null || value.trim() === "") return fallback;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
	return parsed;
}

function readNonNegativeInt(value: string | undefined, fallback: number): number {
	if (value == null || value.trim() === "") return fallback;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 0) return fallback;
	return parsed;
}

function optionalProductionTimeout(env: NodeJS.ProcessEnv, name: string, productionFallback: number): number | undefined {
	const value = env[name];
	if (value != null && value.trim() !== "") return readPositiveInt(value, productionFallback);
	if (env.NODE_ENV === "production") return productionFallback;
	return undefined;
}

/**
 * Single-pod defaults: keep the pool of 25, warm two connections in production,
 * and stop a forgotten transaction or a runaway statement from holding a slot.
 * Development and tests leave timeouts unset unless the operator sets them.
 */
export function resolvePostgresPoolConfig(env: NodeJS.ProcessEnv = process.env): PostgresPoolConfig {
	const max = readPositiveInt(env.DB_POOL_MAX, 25);
	const minFallback = env.NODE_ENV === "production" ? 2 : 0;
	const min = Math.min(readNonNegativeInt(env.DB_POOL_MIN, minFallback), max);
	return {
		max,
		min,
		application_name: env.DB_APPLICATION_NAME?.trim() || "envsync-api",
		statement_timeout: optionalProductionTimeout(env, "DB_STATEMENT_TIMEOUT_MS", 120_000),
		idle_in_transaction_session_timeout: optionalProductionTimeout(env, "DB_IDLE_IN_TRANSACTION_TIMEOUT_MS", 60_000),
	};
}

/**
 * Postgres DB class to get the database instance
 */
export class PostgresDB {
	static db: Kysely<Database> | undefined;
	static postgres?: Pool;

	static async getInstance(): Promise<Kysely<Database>> {
		if (process.env.E2E_DEBUG_AUTH === "1" && !this.postgres) {
			console.log(
				`[DB DEBUG] init host=${config.DATABASE_HOST} port=${config.DATABASE_PORT} db=${config.DATABASE_NAME} user=${config.DATABASE_USER}`,
			);
		}
		if (!this.postgres) {
			const pool = resolvePostgresPoolConfig();
			this.postgres = new Pool({
				database: config.DATABASE_NAME,
				host: config.DATABASE_HOST,
				user: config.DATABASE_USER,
				password: config.DATABASE_PASSWORD,
				port: Number(config.DATABASE_PORT),
				max: pool.max,
				min: pool.min,
				application_name: pool.application_name,
				idleTimeoutMillis: 30_000,
				connectionTimeoutMillis: 5_000,
				...(pool.statement_timeout ? { statement_timeout: pool.statement_timeout } : {}),
				...(pool.idle_in_transaction_session_timeout
					? { idle_in_transaction_session_timeout: pool.idle_in_transaction_session_timeout }
					: {}),
				ssl: config.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : false,
			});
			this.postgres.on("error", (err: Error) => {
				infoLogs(`Postgres pool error: ${err.message}`, LogTypes.ERROR, "DB");
			});
		}

		this.db ??= new Kysely({
			dialect: new PostgresDialect({
				pool: this.postgres,
			}),
			log: KyselyLogger,
		});

		return this.db;
	}

	static get poolSize() {
		return this.postgres?.totalCount ?? 0;
	}

	static get availableConnections() {
		return this.postgres?.idleCount ?? 0;
	}

	/** Short-lived probe so a down server does not cache a failed pool. */
	static async ping(): Promise<boolean> {
		const client = new Client({
			database: config.DATABASE_NAME,
			host: config.DATABASE_HOST,
			user: config.DATABASE_USER,
			password: config.DATABASE_PASSWORD,
			port: Number(config.DATABASE_PORT),
			connectionTimeoutMillis: 2_000,
			query_timeout: 2_000,
			statement_timeout: 2_000,
			ssl: config.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : false,
		});
		client.on("error", () => {
			// connect() rejects; the listener keeps a refused connection from crashing the process.
		});
		try {
			await client.connect();
			await client.query("SELECT 1");
			return true;
		} catch {
			return false;
		} finally {
			try {
				await client.end();
			} catch {
				// The probe client is disposable.
			}
		}
	}

	static async destroy() {
		if (this.db) {
			await this.db.destroy();
		} else if (this.postgres) {
			await this.postgres.end();
		}
		this.db = undefined;
		this.postgres = undefined;
	}
}
