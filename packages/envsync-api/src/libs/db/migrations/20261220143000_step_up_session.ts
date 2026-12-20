import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS step_up_oauth_state (
			state text PRIMARY KEY,
			user_id text NOT NULL,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			directory_user_id text NOT NULL,
			session_key text NOT NULL DEFAULT '',
			return_path text NOT NULL DEFAULT '/org/agent-vault',
			created_at timestamptz NOT NULL DEFAULT now(),
			expires_at timestamptz NOT NULL,
			consumed_at timestamptz
		)
	`.execute(db);
	await sql`
		CREATE TABLE IF NOT EXISTS step_up_elevation (
			id text PRIMARY KEY,
			user_id text NOT NULL,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			directory_user_id text NOT NULL,
			session_key text NOT NULL DEFAULT '',
			elevated_until timestamptz NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS step_up_elevation_active
			ON step_up_elevation (user_id, directory_user_id, session_key, elevated_until)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS step_up_elevation`.execute(db);
	await sql`DROP TABLE IF EXISTS step_up_oauth_state`.execute(db);
}
