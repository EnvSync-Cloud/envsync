import { sql, type Kysely } from "kysely";

/**
 * Member BYOK agent conversations.
 * The provider key stays on ai_gateway (sealed). This table stores only the gateway id.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS byok_conversation (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			member_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			gateway_id text NOT NULL REFERENCES ai_gateway(id) ON DELETE CASCADE,
			project_id text REFERENCES app(id) ON DELETE SET NULL,
			title text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS byok_conversation_org_member
			ON byok_conversation (org_id, member_id)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS byok_conversation`.execute(db);
}
