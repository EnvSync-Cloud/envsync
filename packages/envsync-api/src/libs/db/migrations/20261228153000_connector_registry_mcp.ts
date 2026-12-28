import { sql, type Kysely } from "kysely";

/**
 * First-class MCP connectors and catalog snapshots on token_vault_integration.
 * Existing api_key / header / oauth rows keep working; new columns are nullable.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE token_vault_integration
			DROP CONSTRAINT IF EXISTS token_vault_integration_kind_check
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_integration
			ADD CONSTRAINT token_vault_integration_kind_check
			CHECK (kind IN ('api_key', 'header', 'oauth', 'mcp'))
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_integration
			ADD COLUMN IF NOT EXISTS mcp_url text,
			ADD COLUMN IF NOT EXISTS mcp_transport text,
			ADD COLUMN IF NOT EXISTS static_headers jsonb,
			ADD COLUMN IF NOT EXISTS secret_headers jsonb,
			ADD COLUMN IF NOT EXISTS catalog_id text,
			ADD COLUMN IF NOT EXISTS catalog_version text
	`.execute(db);
	await sql`
		DO $$
		BEGIN
			IF NOT EXISTS (
				SELECT 1 FROM pg_constraint WHERE conname = 'token_vault_integration_mcp_transport_check'
			) THEN
				ALTER TABLE token_vault_integration
					ADD CONSTRAINT token_vault_integration_mcp_transport_check
					CHECK (mcp_transport IS NULL OR mcp_transport IN ('streamable-http', 'sse'));
			END IF;
		END $$
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE token_vault_integration
			DROP CONSTRAINT IF EXISTS token_vault_integration_mcp_transport_check
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_integration
			DROP COLUMN IF EXISTS mcp_url,
			DROP COLUMN IF EXISTS mcp_transport,
			DROP COLUMN IF EXISTS static_headers,
			DROP COLUMN IF EXISTS secret_headers,
			DROP COLUMN IF EXISTS catalog_id,
			DROP COLUMN IF EXISTS catalog_version
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_integration
			DROP CONSTRAINT IF EXISTS token_vault_integration_kind_check
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_integration
			ADD CONSTRAINT token_vault_integration_kind_check
			CHECK (kind IN ('api_key', 'header', 'oauth'))
	`.execute(db);
}
