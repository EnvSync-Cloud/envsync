import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS token_vault_access (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			name text NOT NULL,
			step_up_required boolean NOT NULL DEFAULT false,
			created_by text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now(),
			CONSTRAINT token_vault_access_name_unique UNIQUE (org_id, name)
		)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS token_vault_integration (
			id text PRIMARY KEY,
			access_id text NOT NULL REFERENCES token_vault_access(id) ON DELETE CASCADE,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			name text NOT NULL,
			kind text NOT NULL CHECK (kind IN ('api_key', 'header', 'oauth')),
			host text NOT NULL,
			header_name text,
			header_prefix text,
			query_param text,
			env_name text,
			path_prefix text,
			oauth_authorize_url text,
			oauth_token_url text,
			oauth_scopes text NOT NULL DEFAULT '',
			oauth_client_id text,
			vault_key text,
			credential_hint text,
			status text NOT NULL CHECK (status IN ('pending_auth', 'active')),
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS token_vault_integration_access
			ON token_vault_integration (access_id, host)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS token_vault_user_credential (
			id text PRIMARY KEY,
			integration_id text NOT NULL REFERENCES token_vault_integration(id) ON DELETE CASCADE,
			user_id text NOT NULL,
			vault_key text NOT NULL,
			status text NOT NULL CHECK (status IN ('pending_auth', 'active')),
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now(),
			CONSTRAINT token_vault_user_credential_unique UNIQUE (integration_id, user_id)
		)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS token_vault_user_credential`.execute(db);
	await sql`DROP TABLE IF EXISTS token_vault_integration`.execute(db);
	await sql`DROP TABLE IF EXISTS token_vault_access`.execute(db);
}
