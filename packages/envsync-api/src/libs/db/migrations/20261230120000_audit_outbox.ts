import { sql, type Kysely } from "kysely";

/**
 * Durable audit outbox. The HTTP request inserts a row and returns.
 * A single-writer worker per org applies the hash chain, then fans out webhooks.
 * Idempotent so a retried migrator does not fail after a partial apply.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS audit_outbox (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
			payload jsonb NOT NULL,
			status text NOT NULL DEFAULT 'pending',
			attempts integer NOT NULL DEFAULT 0,
			created_at timestamptz NOT NULL,
			updated_at timestamptz NOT NULL
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS audit_outbox_poll_idx
			ON audit_outbox (status, org_id, created_at)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP INDEX IF EXISTS audit_outbox_poll_idx`.execute(db);
	await sql`DROP TABLE IF EXISTS audit_outbox`.execute(db);
}
