import { sql, type Kysely } from "kysely";

/**
 * Optional custom logo URL on attached connectors. Catalog presets resolve
 * logo_url at read time from the live catalog unless this column is set.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE token_vault_integration
			ADD COLUMN IF NOT EXISTS logo_url text
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE token_vault_integration
			DROP COLUMN IF EXISTS logo_url
	`.execute(db);
}
