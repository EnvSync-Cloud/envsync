import { sql, type Kysely } from "kysely";

/**
 * One EnvSync tenant to one Atrium organization.
 * The row is not a foreign key: it has to outlive the tenant so a failed
 * Atrium delete can be retried. Uniqueness is on both sides.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS atrium_org_link (
			org_id text PRIMARY KEY,
			atrium_org_id text,
			status text NOT NULL DEFAULT 'pending',
			attempt_count integer NOT NULL DEFAULT 0,
			last_error text,
			last_attempt_at timestamptz,
			next_attempt_at timestamptz,
			pushed_name text,
			pushed_slug text,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now(),
			CONSTRAINT atrium_org_link_status_check
				CHECK (status IN ('pending', 'linked', 'failed', 'delete_pending', 'deleted')),
			CONSTRAINT atrium_org_link_attempt_count_check
				CHECK (attempt_count >= 0)
		)
	`.execute(db);

	await sql`
		CREATE UNIQUE INDEX IF NOT EXISTS atrium_org_link_atrium_org_id_uidx
			ON atrium_org_link (atrium_org_id)
			WHERE atrium_org_id IS NOT NULL
	`.execute(db);

	await sql`
		CREATE INDEX IF NOT EXISTS atrium_org_link_retry_idx
			ON atrium_org_link (status, next_attempt_at)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS atrium_org_member_link (
			org_id text NOT NULL,
			auth_service_id text NOT NULL,
			action text NOT NULL,
			status text NOT NULL DEFAULT 'pending',
			role text NOT NULL DEFAULT 'member',
			attempt_count integer NOT NULL DEFAULT 0,
			last_error text,
			last_attempt_at timestamptz,
			next_attempt_at timestamptz,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now(),
			PRIMARY KEY (org_id, auth_service_id),
			CONSTRAINT atrium_org_member_link_action_check
				CHECK (action IN ('add', 'remove')),
			CONSTRAINT atrium_org_member_link_status_check
				CHECK (status IN ('pending', 'linked', 'failed', 'unsupported')),
			CONSTRAINT atrium_org_member_link_role_check
				CHECK (role IN ('member', 'admin')),
			CONSTRAINT atrium_org_member_link_attempt_count_check
				CHECK (attempt_count >= 0)
		)
	`.execute(db);

	await sql`
		CREATE INDEX IF NOT EXISTS atrium_org_member_link_retry_idx
			ON atrium_org_member_link (status, next_attempt_at)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS atrium_org_member_link`.execute(db);
	await sql`DROP TABLE IF EXISTS atrium_org_link`.execute(db);
}
