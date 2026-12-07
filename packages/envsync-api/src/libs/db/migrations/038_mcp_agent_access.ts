import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE org_role
			ADD COLUMN IF NOT EXISTS can_manage_agent_dcr boolean NOT NULL DEFAULT false
	`.execute(db);

	await sql`
		UPDATE org_role
		SET can_manage_agent_dcr = true
		WHERE is_admin IS TRUE OR is_master IS TRUE OR name = 'Manager'
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS mcp_agent_client (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			client_id text NOT NULL UNIQUE,
			client_name text NOT NULL,
			secret_hash text NOT NULL,
			approval_status text NOT NULL DEFAULT 'pending',
			approved_at timestamptz,
			revoked_at timestamptz,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now(),
			CONSTRAINT mcp_agent_client_approval_status_check
				CHECK (approval_status IN ('pending', 'approved', 'revoked'))
		)
	`.execute(db);

	await sql`
		CREATE INDEX IF NOT EXISTS mcp_agent_client_org
			ON mcp_agent_client (org_id, approval_status)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS mcp_agent_token (
			id text PRIMARY KEY,
			agent_client_id text NOT NULL REFERENCES mcp_agent_client(id) ON DELETE CASCADE,
			token_hash text NOT NULL UNIQUE,
			created_at timestamptz NOT NULL DEFAULT now(),
			revoked_at timestamptz
		)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS mcp_secret (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			app_id text NOT NULL,
			env_type_id text NOT NULL,
			key text NOT NULL,
			value text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now(),
			CONSTRAINT mcp_secret_identity_unique UNIQUE (org_id, app_id, env_type_id, key)
		)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS mcp_change_request (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			agent_client_id text NOT NULL REFERENCES mcp_agent_client(id) ON DELETE CASCADE,
			app_id text NOT NULL,
			env_type_id text NOT NULL,
			key text NOT NULL,
			proposed_value text NOT NULL,
			operation text NOT NULL,
			status text NOT NULL DEFAULT 'pending',
			applied_at timestamptz,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now(),
			CONSTRAINT mcp_change_request_operation_check CHECK (operation IN ('CREATE', 'UPDATE')),
			CONSTRAINT mcp_change_request_status_check CHECK (status IN ('pending', 'approved'))
		)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS atrium_audit_event (
			id text PRIMARY KEY,
			actor_client_id text NOT NULL,
			action text NOT NULL,
			target_type text NOT NULL,
			target_id text NOT NULL,
			org_id text REFERENCES orgs(id) ON DELETE CASCADE,
			metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);

	await sql`
		CREATE INDEX IF NOT EXISTS atrium_audit_event_actor
			ON atrium_audit_event (actor_client_id, action)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS mcp_change_request`.execute(db);
	await sql`DROP TABLE IF EXISTS mcp_agent_token`.execute(db);
	await sql`DROP TABLE IF EXISTS mcp_secret`.execute(db);
	await sql`DROP TABLE IF EXISTS mcp_agent_client`.execute(db);
	await sql`DROP TABLE IF EXISTS atrium_audit_event`.execute(db);
	await sql`ALTER TABLE org_role DROP COLUMN IF EXISTS can_manage_agent_dcr`.execute(db);
}
