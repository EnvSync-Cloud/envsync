import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS product_tour_state (
			user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			status text NOT NULL DEFAULT 'none',
			started_at timestamptz,
			completed_at timestamptz,
			skipped_at timestamptz,
			dismissed_at timestamptz,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS product_tour_state_org_status
			ON product_tour_state (org_id, status)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS product_tour_state`.execute(db);
}
