import { sql, type Kysely, type RawBuilder } from "kysely";

import { dropInvalidIndexIfPresent } from "../concurrent-index";

/**
 * Hot-path indexes for audit pagination, the audit hash-chain head, and
 * secret/env point-in-time lookups.
 *
 * `disableTransactions` makes TransactionAwareMigrator run this file outside
 * Kysely's migration transaction. Postgres rejects CREATE INDEX CONCURRENTLY
 * inside a transaction block, and a plain CREATE INDEX takes ACCESS EXCLUSIVE
 * for the whole build.
 *
 * A failed CONCURRENTLY build leaves an invalid index. IF NOT EXISTS would
 * then skip the rebuild, so each statement drops an invalid index of the same
 * name first. service_tokens has no is_active column; the token list is
 * (org_id, created_at DESC). DROP INDEX CONCURRENTLY is also non-transactional,
 * so `down` uses the same flag.
 */
export const disableTransactions = true;

async function createConcurrentIndex(
	db: Kysely<any>,
	name: string,
	statement: RawBuilder<unknown>,
): Promise<void> {
	await dropInvalidIndexIfPresent(db, name);
	await statement.execute(db);
}

export async function up(db: Kysely<any>): Promise<void> {
	await createConcurrentIndex(db, "audit_log_org_created_idx", sql`
		CREATE INDEX CONCURRENTLY IF NOT EXISTS audit_log_org_created_idx
			ON audit_log (org_id, created_at DESC)
	`);
	await createConcurrentIndex(db, "audit_log_org_chain_head_idx", sql`
		CREATE INDEX CONCURRENTLY IF NOT EXISTS audit_log_org_chain_head_idx
			ON audit_log (org_id, created_at DESC)
			WHERE entry_hash IS NOT NULL
	`);
	await createConcurrentIndex(db, "audit_log_org_action_created_idx", sql`
		CREATE INDEX CONCURRENTLY IF NOT EXISTS audit_log_org_action_created_idx
			ON audit_log (org_id, action, created_at DESC)
	`);
	await createConcurrentIndex(db, "audit_log_org_user_created_idx", sql`
		CREATE INDEX CONCURRENTLY IF NOT EXISTS audit_log_org_user_created_idx
			ON audit_log (org_id, user_id, created_at DESC)
	`);

	await createConcurrentIndex(db, "secret_store_pit_scope_created_idx", sql`
		CREATE INDEX CONCURRENTLY IF NOT EXISTS secret_store_pit_scope_created_idx
			ON secret_store_pit (org_id, app_id, env_type_id, created_at)
	`);
	await createConcurrentIndex(db, "secret_store_pit_change_created_idx", sql`
		CREATE INDEX CONCURRENTLY IF NOT EXISTS secret_store_pit_change_created_idx
			ON secret_store_pit_change_request (secret_store_pit_id, created_at)
	`);
	await createConcurrentIndex(db, "env_store_pit_scope_created_idx", sql`
		CREATE INDEX CONCURRENTLY IF NOT EXISTS env_store_pit_scope_created_idx
			ON env_store_pit (org_id, app_id, env_type_id, created_at)
	`);
	await createConcurrentIndex(db, "env_store_pit_change_created_idx", sql`
		CREATE INDEX CONCURRENTLY IF NOT EXISTS env_store_pit_change_created_idx
			ON env_store_pit_change_request (env_store_pit_id, created_at)
	`);

	await createConcurrentIndex(db, "change_request_org_status_created_idx", sql`
		CREATE INDEX CONCURRENTLY IF NOT EXISTS change_request_org_status_created_idx
			ON change_request (org_id, status, created_at DESC)
	`);
	await createConcurrentIndex(db, "api_keys_org_active_idx", sql`
		CREATE INDEX CONCURRENTLY IF NOT EXISTS api_keys_org_active_idx
			ON api_keys (org_id, is_active)
	`);
	await createConcurrentIndex(db, "users_org_active_login_idx", sql`
		CREATE INDEX CONCURRENTLY IF NOT EXISTS users_org_active_login_idx
			ON users (org_id, is_active, last_login DESC)
	`);
	await createConcurrentIndex(db, "service_tokens_org_created_idx", sql`
		CREATE INDEX CONCURRENTLY IF NOT EXISTS service_tokens_org_created_idx
			ON service_tokens (org_id, created_at DESC)
	`);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP INDEX CONCURRENTLY IF EXISTS service_tokens_org_created_idx`.execute(db);
	await sql`DROP INDEX CONCURRENTLY IF EXISTS users_org_active_login_idx`.execute(db);
	await sql`DROP INDEX CONCURRENTLY IF EXISTS api_keys_org_active_idx`.execute(db);
	await sql`DROP INDEX CONCURRENTLY IF EXISTS change_request_org_status_created_idx`.execute(db);
	await sql`DROP INDEX CONCURRENTLY IF EXISTS env_store_pit_change_created_idx`.execute(db);
	await sql`DROP INDEX CONCURRENTLY IF EXISTS env_store_pit_scope_created_idx`.execute(db);
	await sql`DROP INDEX CONCURRENTLY IF EXISTS secret_store_pit_change_created_idx`.execute(db);
	await sql`DROP INDEX CONCURRENTLY IF EXISTS secret_store_pit_scope_created_idx`.execute(db);
	await sql`DROP INDEX CONCURRENTLY IF EXISTS audit_log_org_user_created_idx`.execute(db);
	await sql`DROP INDEX CONCURRENTLY IF EXISTS audit_log_org_action_created_idx`.execute(db);
	await sql`DROP INDEX CONCURRENTLY IF EXISTS audit_log_org_chain_head_idx`.execute(db);
	await sql`DROP INDEX CONCURRENTLY IF EXISTS audit_log_org_created_idx`.execute(db);
}
