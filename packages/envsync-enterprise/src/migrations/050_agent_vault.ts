import { sql, type Kysely } from "kysely";

// Formerly 035_agent_vault. That name sorts into the already-executed prefix
// (035_session_devices) and Kysely then refuses every later migration.
// Keep this file at 050 or later, after 049_access_tree_oauth_pending_unique.
export async function up(db: Kysely<any>): Promise<void> {
	// Rotation connection config is sealed in miniKMS; the column the rotation
	// service writes to did not exist yet.
	await sql`ALTER TABLE rotation_policies ADD COLUMN IF NOT EXISTS connection_config_encrypted text`.execute(db);

	// The expiry worker audits who the expired lease was issued to.
	await sql`ALTER TABLE dynamic_secret_leases ADD COLUMN IF NOT EXISTS created_by text`.execute(db);

	// The rotation that created a state row records which version the old
	// credential belongs to, so its version row can be marked revoked at the
	// end of the dual window.
	await sql`ALTER TABLE rotation_state ADD COLUMN IF NOT EXISTS old_version_id uuid`.execute(db);

	// Rotation versions are metadata only. No credential/value column ever.
	await sql`
		CREATE TABLE IF NOT EXISTS secret_rotation_versions (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			org_id text NOT NULL,
			rotation_policy_id uuid NOT NULL REFERENCES rotation_policies(id) ON DELETE CASCADE,
			version integer NOT NULL,
			actor text NOT NULL DEFAULT 'scheduler',
			status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'expired')),
			revoked_at timestamptz,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);

	// Deny-by-default access policy for Agent Vault actions
	// (issue, use, revoke, rotate, inject). A missing row means deny.
	await sql`
		CREATE TABLE IF NOT EXISTS vault_access_policies (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			subject text NOT NULL,
			action text NOT NULL CHECK (action IN ('issue', 'use', 'revoke', 'rotate', 'inject')),
			resource text NOT NULL,
			effect text NOT NULL DEFAULT 'allow' CHECK (effect IN ('allow', 'deny')),
			created_by text,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);

	await sql`CREATE INDEX IF NOT EXISTS idx_secret_rotation_versions_policy_id ON secret_rotation_versions(rotation_policy_id)`.execute(db);
	await sql`CREATE INDEX IF NOT EXISTS idx_secret_rotation_versions_policy_version ON secret_rotation_versions(rotation_policy_id, version)`.execute(db);
	await sql`CREATE INDEX IF NOT EXISTS idx_vault_access_policies_lookup ON vault_access_policies(org_id, subject, action, resource)`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS vault_access_policies`.execute(db);
	await sql`DROP TABLE IF EXISTS secret_rotation_versions`.execute(db);
	await sql`ALTER TABLE rotation_state DROP COLUMN IF EXISTS old_version_id`.execute(db);
	await sql`ALTER TABLE dynamic_secret_leases DROP COLUMN IF EXISTS created_by`.execute(db);
	await sql`ALTER TABLE rotation_policies DROP COLUMN IF EXISTS connection_config_encrypted`.execute(db);
}
