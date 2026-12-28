import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE org_role
			ADD COLUMN IF NOT EXISTS toggle_token_vault boolean NOT NULL DEFAULT false
	`.execute(db);
	await sql`
		ALTER TABLE org_role
			ADD COLUMN IF NOT EXISTS configure_token_vault boolean NOT NULL DEFAULT false
	`.execute(db);
	await sql`
		UPDATE org_role
		SET toggle_token_vault = true
		WHERE is_admin = true OR is_master = true
	`.execute(db);
	await sql`
		UPDATE org_role
		SET configure_token_vault = true
		WHERE is_admin = true OR is_master = true OR lower(name) = 'manager'
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS token_vault_attachment (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			app_id text NOT NULL REFERENCES app(id) ON DELETE CASCADE,
			env_type_id text REFERENCES env_type(id) ON DELETE CASCADE,
			path_prefix text,
			created_by text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS token_vault_attachment_org
			ON token_vault_attachment (org_id)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS token_vault_reference (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			kind text NOT NULL CHECK (kind IN ('standing', 'session', 'llm_request')),
			name text NOT NULL,
			app_id text,
			env_type_id text,
			env_key text,
			session_id text,
			status text NOT NULL CHECK (status IN ('active', 'pending_collection')),
			created_by text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS token_vault_reference_org
			ON token_vault_reference (org_id)
	`.execute(db);
	await sql`
		CREATE UNIQUE INDEX IF NOT EXISTS token_vault_standing_key
			ON token_vault_reference (org_id, app_id, env_type_id, env_key)
			WHERE kind = 'standing'
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS token_vault_reference`.execute(db);
	await sql`DROP TABLE IF EXISTS token_vault_attachment`.execute(db);
	await sql`ALTER TABLE org_role DROP COLUMN IF EXISTS configure_token_vault`.execute(db);
	await sql`ALTER TABLE org_role DROP COLUMN IF EXISTS toggle_token_vault`.execute(db);
}
