import { sql, type Kysely } from "kysely";

/**
 * Role-scoped group budgets need the caller's role on usage rows.
 * Identity id alone cannot reconstruct org-role membership after the fact.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE ai_gateway_usage
			ADD COLUMN IF NOT EXISTS role_id text
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE ai_gateway_usage
			DROP COLUMN IF EXISTS role_id
	`.execute(db);
}
