import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS machine_identity (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			name text NOT NULL,
			kind text NOT NULL CHECK (kind IN ('agent', 'ci')),
			client_id text NOT NULL,
			device_key text NOT NULL,
			device_key_hash text NOT NULL,
			device_key_hint text NOT NULL DEFAULT '',
			token_hash text NOT NULL,
			token_expires_at timestamptz NOT NULL,
			token_lifetime_seconds integer NOT NULL DEFAULT 900,
			status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
			revoked_at timestamptz,
			revoked_by text,
			created_by text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now(),
			CONSTRAINT machine_identity_client_id_unique UNIQUE (org_id, client_id)
		)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS machine_identity_policy (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			identity_id uuid NOT NULL REFERENCES machine_identity(id) ON DELETE CASCADE,
			project_id text NOT NULL,
			env_id text NOT NULL DEFAULT '*',
			path_prefix text NOT NULL,
			action text NOT NULL CHECK (action IN ('read', 'inject')),
			created_by text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now(),
			CONSTRAINT machine_identity_policy_unique
				UNIQUE (identity_id, project_id, env_id, path_prefix, action)
		)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS machine_identity_audit (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			identity_id uuid,
			client_id text NOT NULL DEFAULT '',
			project_id text NOT NULL DEFAULT '',
			env_id text NOT NULL DEFAULT '',
			path text NOT NULL DEFAULT '',
			action text NOT NULL,
			decision text NOT NULL CHECK (decision IN ('allow', 'deny')),
			reason text NOT NULL DEFAULT '',
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);

	await sql`CREATE INDEX IF NOT EXISTS idx_machine_identity_org_id ON machine_identity(org_id)`.execute(db);
	await sql`CREATE INDEX IF NOT EXISTS idx_machine_identity_client_id ON machine_identity(client_id)`.execute(db);
	await sql`CREATE INDEX IF NOT EXISTS idx_machine_identity_token_hash ON machine_identity(token_hash)`.execute(db);
	await sql`CREATE INDEX IF NOT EXISTS idx_machine_identity_policy_identity ON machine_identity_policy(identity_id)`.execute(db);
	await sql`CREATE INDEX IF NOT EXISTS idx_machine_identity_audit_org ON machine_identity_audit(org_id, created_at)`.execute(db);
	await sql`CREATE INDEX IF NOT EXISTS idx_machine_identity_audit_identity ON machine_identity_audit(identity_id, created_at)`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS machine_identity_audit`.execute(db);
	await sql`DROP TABLE IF EXISTS machine_identity_policy`.execute(db);
	await sql`DROP TABLE IF EXISTS machine_identity`.execute(db);
}
