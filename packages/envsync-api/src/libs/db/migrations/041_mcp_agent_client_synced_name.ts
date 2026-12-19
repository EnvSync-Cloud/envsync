import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE mcp_agent_client
			ADD COLUMN IF NOT EXISTS synced_client_name text
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`ALTER TABLE mcp_agent_client DROP COLUMN IF EXISTS synced_client_name`.execute(db);
}
