import { sql, type Kysely } from "kysely";

/**
 * Organization default AI gateway. Unnamed multi-gateway proxy calls resolve
 * to this row. Explicit x-envsync-gateway / body.gateway still wins.
 *
 * At most one default per org. Existing orgs keep their oldest gateway as
 * the default so adding a second provider does not 422 unnamed clients.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE ai_gateway
			ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false
	`.execute(db);
	await sql`
		UPDATE ai_gateway AS g
		SET is_default = true
		WHERE g.id = (
			SELECT id
			FROM ai_gateway AS oldest
			WHERE oldest.org_id = g.org_id
			ORDER BY oldest.created_at ASC, oldest.id ASC
			LIMIT 1
		)
	`.execute(db);
	await sql`
		CREATE UNIQUE INDEX IF NOT EXISTS ai_gateway_org_default
			ON ai_gateway (org_id)
			WHERE is_default
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP INDEX IF EXISTS ai_gateway_org_default`.execute(db);
	await sql`ALTER TABLE ai_gateway DROP COLUMN IF EXISTS is_default`.execute(db);
}
