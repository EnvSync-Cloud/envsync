import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	// Older rows could hold several pending transactions for the same
	// (integration_id, user_id). Keep the newest one so the unique index below
	// can be built.
	await sql`
		DELETE FROM access_tree_oauth_state a
		USING access_tree_oauth_state b
		WHERE a.integration_id = b.integration_id
			AND a.user_id = b.user_id
			AND a.consumed_at IS NULL
			AND b.consumed_at IS NULL
			AND (a.created_at < b.created_at OR (a.created_at = b.created_at AND a.id < b.id))
	`.execute(db);
	// One pending transaction per (integration_id, user_id): a concurrent
	// OAuth start must reuse the pending row instead of inserting a second one.
	await sql`
		CREATE UNIQUE INDEX IF NOT EXISTS access_tree_oauth_state_pending_unique
			ON access_tree_oauth_state (integration_id, user_id)
			WHERE consumed_at IS NULL
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP INDEX IF EXISTS access_tree_oauth_state_pending_unique`.execute(db);
}
