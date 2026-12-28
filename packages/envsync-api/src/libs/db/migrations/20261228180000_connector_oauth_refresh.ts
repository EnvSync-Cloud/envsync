import { sql, type Kysely } from "kysely";

/**
 * OAuth MCP connectors plus token refresh metadata.
 * Status `needs_reauth` is additive. oauth_config snapshots provider extras
 * (resource, user_scope, DCR) so a later catalog bump cannot rewrite them.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE token_vault_integration
			DROP CONSTRAINT IF EXISTS token_vault_integration_status_check
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_integration
			ADD CONSTRAINT token_vault_integration_status_check
			CHECK (status IN ('pending_auth', 'active', 'needs_reauth'))
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_user_credential
			DROP CONSTRAINT IF EXISTS token_vault_user_credential_status_check
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_user_credential
			ADD CONSTRAINT token_vault_user_credential_status_check
			CHECK (status IN ('pending_auth', 'active', 'needs_reauth'))
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_integration
			ADD COLUMN IF NOT EXISTS oauth_config jsonb
	`.execute(db);
	await sql`
		ALTER TABLE access_tree_oauth_state
			ADD COLUMN IF NOT EXISTS redirect_uri text,
			ADD COLUMN IF NOT EXISTS oauth_client_id text
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE access_tree_oauth_state
			DROP COLUMN IF EXISTS redirect_uri,
			DROP COLUMN IF EXISTS oauth_client_id
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_integration
			DROP COLUMN IF EXISTS oauth_config
	`.execute(db);
	await sql`
		UPDATE token_vault_user_credential SET status = 'pending_auth' WHERE status = 'needs_reauth'
	`.execute(db);
	await sql`
		UPDATE token_vault_integration SET status = 'pending_auth' WHERE status = 'needs_reauth'
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_user_credential
			DROP CONSTRAINT IF EXISTS token_vault_user_credential_status_check
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_user_credential
			ADD CONSTRAINT token_vault_user_credential_status_check
			CHECK (status IN ('pending_auth', 'active'))
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_integration
			DROP CONSTRAINT IF EXISTS token_vault_integration_status_check
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_integration
			ADD CONSTRAINT token_vault_integration_status_check
			CHECK (status IN ('pending_auth', 'active'))
	`.execute(db);
}
