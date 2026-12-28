import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE mcp_agent_client
			ADD COLUMN IF NOT EXISTS oauth_logo_uri text
	`.execute(db);
	await sql`
		ALTER TABLE mcp_agent_client
			ADD COLUMN IF NOT EXISTS oauth_client_uri text
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`ALTER TABLE mcp_agent_client DROP COLUMN IF EXISTS oauth_client_uri`.execute(db);
	await sql`ALTER TABLE mcp_agent_client DROP COLUMN IF EXISTS oauth_logo_uri`.execute(db);
}
