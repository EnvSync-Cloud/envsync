import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE mcp_agent_client
			ADD COLUMN IF NOT EXISTS atrium_client_id text
	`.execute(db);

	await sql`
		CREATE UNIQUE INDEX IF NOT EXISTS mcp_agent_client_org_atrium_client
			ON mcp_agent_client (org_id, atrium_client_id)
			WHERE atrium_client_id IS NOT NULL
	`.execute(db);

	await sql`
		ALTER TABLE mcp_change_request
			ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`ALTER TABLE mcp_change_request DROP COLUMN IF EXISTS metadata`.execute(db);
	await sql`DROP INDEX IF EXISTS mcp_agent_client_org_atrium_client`.execute(db);
	await sql`ALTER TABLE mcp_agent_client DROP COLUMN IF EXISTS atrium_client_id`.execute(db);
}
