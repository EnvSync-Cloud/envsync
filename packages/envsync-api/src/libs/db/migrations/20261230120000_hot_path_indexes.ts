import { sql, type Kysely } from "kysely";

/**
 * Hot-path indexes for audit pagination, the audit hash-chain head, and
 * secret/env point-in-time lookups.
 *
 * Kysely runs each migration inside a transaction, so these statements use
 * IF NOT EXISTS and do not use CONCURRENTLY (Postgres rejects that inside a
 * transaction block). service_tokens has no is_active column; the token list
 * is (org_id, created_at DESC).
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE INDEX IF NOT EXISTS audit_log_org_created_idx
			ON audit_log (org_id, created_at DESC)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS audit_log_org_chain_head_idx
			ON audit_log (org_id, created_at DESC)
			WHERE entry_hash IS NOT NULL
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS audit_log_org_action_created_idx
			ON audit_log (org_id, action, created_at DESC)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS audit_log_org_user_created_idx
			ON audit_log (org_id, user_id, created_at DESC)
	`.execute(db);

	await sql`
		CREATE INDEX IF NOT EXISTS secret_store_pit_scope_created_idx
			ON secret_store_pit (org_id, app_id, env_type_id, created_at)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS secret_store_pit_change_created_idx
			ON secret_store_pit_change_request (secret_store_pit_id, created_at)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS env_store_pit_scope_created_idx
			ON env_store_pit (org_id, app_id, env_type_id, created_at)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS env_store_pit_change_created_idx
			ON env_store_pit_change_request (env_store_pit_id, created_at)
	`.execute(db);

	await sql`
		CREATE INDEX IF NOT EXISTS change_request_org_status_created_idx
			ON change_request (org_id, status, created_at DESC)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS api_keys_org_active_idx
			ON api_keys (org_id, is_active)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS users_org_active_login_idx
			ON users (org_id, is_active, last_login DESC)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS service_tokens_org_created_idx
			ON service_tokens (org_id, created_at DESC)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP INDEX IF EXISTS service_tokens_org_created_idx`.execute(db);
	await sql`DROP INDEX IF EXISTS users_org_active_login_idx`.execute(db);
	await sql`DROP INDEX IF EXISTS api_keys_org_active_idx`.execute(db);
	await sql`DROP INDEX IF EXISTS change_request_org_status_created_idx`.execute(db);
	await sql`DROP INDEX IF EXISTS env_store_pit_change_created_idx`.execute(db);
	await sql`DROP INDEX IF EXISTS env_store_pit_scope_created_idx`.execute(db);
	await sql`DROP INDEX IF EXISTS secret_store_pit_change_created_idx`.execute(db);
	await sql`DROP INDEX IF EXISTS secret_store_pit_scope_created_idx`.execute(db);
	await sql`DROP INDEX IF EXISTS audit_log_org_user_created_idx`.execute(db);
	await sql`DROP INDEX IF EXISTS audit_log_org_action_created_idx`.execute(db);
	await sql`DROP INDEX IF EXISTS audit_log_org_chain_head_idx`.execute(db);
	await sql`DROP INDEX IF EXISTS audit_log_org_created_idx`.execute(db);
}
