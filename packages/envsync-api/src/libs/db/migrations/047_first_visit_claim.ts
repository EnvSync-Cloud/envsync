import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS first_visit_claim (
			id text PRIMARY KEY,
			owner text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS first_visit_claim`.execute(db);
}
