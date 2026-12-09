import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS mcp_tool_audit (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			agent_client_id text,
			tool_name text NOT NULL,
			operation text NOT NULL CHECK (operation IN ('create', 'update', 'delete')),
			target_app_id text,
			target_env_type_id text,
			target_key text,
			decision text NOT NULL CHECK (decision IN ('step_up_required', 'cli_only')),
			metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS mcp_tool_audit_org
			ON mcp_tool_audit (org_id, created_at DESC)
	`.execute(db);
	await sql`
		ALTER TABLE mcp_tool_audit
			ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS mcp_tool_audit`.execute(db);
}
