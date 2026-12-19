import { sql, type Kysely } from "kysely";

/**
 * Machine policies bind to the access tree's application and environment.
 * ON DELETE SET NULL keeps the human tree when an app or environment is
 * removed. A null app_id fails closed for machine callers.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE token_vault_access
			ADD COLUMN IF NOT EXISTS app_id text REFERENCES app(id) ON DELETE SET NULL
	`.execute(db);
	await sql`
		ALTER TABLE token_vault_access
			ADD COLUMN IF NOT EXISTS env_type_id text REFERENCES env_type(id) ON DELETE SET NULL
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`ALTER TABLE token_vault_access DROP COLUMN IF EXISTS env_type_id`.execute(db);
	await sql`ALTER TABLE token_vault_access DROP COLUMN IF EXISTS app_id`.execute(db);
}
