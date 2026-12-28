import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS access_tree_oauth_state (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			access_id text NOT NULL REFERENCES token_vault_access(id) ON DELETE CASCADE,
			integration_id text NOT NULL REFERENCES token_vault_integration(id) ON DELETE CASCADE,
			user_id text NOT NULL,
			code_verifier text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			expires_at timestamptz NOT NULL,
			consumed_at timestamptz
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS access_tree_oauth_state_pending
			ON access_tree_oauth_state (integration_id, user_id, consumed_at)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS access_tree_oauth_state`.execute(db);
}
