import { sql, type Kysely } from "kysely";

/**
 * Optimistic revision for inline org KMS config edits.
 *
 * Named 052 because this directory already uses 051_dynamic_secret_egress.
 * 036 is taken in the API migration directory (036_minikms_org_sessions) and
 * must not be reused: Kysely orders the combined migration list by name.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE org_kms_config
		ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS kms_edit_revision (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			resource_type text NOT NULL,
			resource_id text NOT NULL,
			revision integer NOT NULL,
			actor_id text,
			field_changes jsonb NOT NULL,
			sealed_envelope bytea,
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);

	await sql`
		CREATE UNIQUE INDEX IF NOT EXISTS kms_edit_revision_resource_revision
		ON kms_edit_revision (org_id, resource_type, resource_id, revision)
	`.execute(db);

	await sql`
		CREATE INDEX IF NOT EXISTS kms_edit_revision_org_created
		ON kms_edit_revision (org_id, created_at)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP INDEX IF EXISTS kms_edit_revision_org_created`.execute(db);
	await sql`DROP INDEX IF EXISTS kms_edit_revision_resource_revision`.execute(db);
	await sql`DROP TABLE IF EXISTS kms_edit_revision`.execute(db);
	await sql`ALTER TABLE org_kms_config DROP COLUMN IF EXISTS revision`.execute(db);
}
