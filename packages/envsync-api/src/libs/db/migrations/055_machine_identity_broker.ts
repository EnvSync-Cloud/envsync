import { sql, type Kysely } from "kysely";

/**
 * Broker agents are DPoP sessions, not miv1 bearer tokens.
 * `credential` distinguishes them. `access_name` is the one tree a broker
 * start opened. The partial unique index lets the same device hold one live
 * row per tree. `device_key_hash` on those rows is `cnf.jkt`.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`ALTER TABLE machine_identity ADD COLUMN IF NOT EXISTS credential text NOT NULL DEFAULT 'token'`.execute(db);
	await sql`ALTER TABLE machine_identity ADD COLUMN IF NOT EXISTS access_name text NOT NULL DEFAULT ''`.execute(db);
	await sql`
		DO $$
		BEGIN
			IF NOT EXISTS (
				SELECT 1 FROM pg_constraint WHERE conname = 'machine_identity_credential_check'
			) THEN
				ALTER TABLE machine_identity
					ADD CONSTRAINT machine_identity_credential_check
					CHECK (credential IN ('token', 'dpop'));
			END IF;
		END $$
	`.execute(db);
	await sql`
		CREATE UNIQUE INDEX IF NOT EXISTS machine_identity_dpop_device_tree
		ON machine_identity (org_id, device_key_hash, access_name)
		WHERE credential = 'dpop'
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP INDEX IF EXISTS machine_identity_dpop_device_tree`.execute(db);
	await sql`ALTER TABLE machine_identity DROP CONSTRAINT IF EXISTS machine_identity_credential_check`.execute(db);
	await sql`ALTER TABLE machine_identity DROP COLUMN IF EXISTS access_name`.execute(db);
	await sql`ALTER TABLE machine_identity DROP COLUMN IF EXISTS credential`.execute(db);
}
