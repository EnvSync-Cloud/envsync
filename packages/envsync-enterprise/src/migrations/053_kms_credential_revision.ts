import { sql, type Kysely } from "kysely";

/**
 * Optimistic revision for inline KMS credential edits (purpose=kms org_secret).
 *
 * 052 already created kms_edit_revision. This column is the credential's
 * expected revision. 053 is the next free name after 050..052. Do not reuse
 * 037: Kysely orders the combined API and enterprise migration list by name,
 * and lower numbers are already taken.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE org_secret
		ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`ALTER TABLE org_secret DROP COLUMN IF EXISTS revision`.execute(db);
}
