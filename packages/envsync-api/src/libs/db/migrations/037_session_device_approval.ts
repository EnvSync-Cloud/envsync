import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE session_devices
			ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'active'
	`.execute(db);

	await sql`
		DO $$
		BEGIN
			ALTER TABLE session_devices
				ADD CONSTRAINT session_devices_approval_status_check
				CHECK (approval_status IN ('active', 'pending'));
		EXCEPTION
			WHEN duplicate_object THEN NULL;
		END $$
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE session_devices
			DROP CONSTRAINT IF EXISTS session_devices_approval_status_check
	`.execute(db);
	await sql`
		ALTER TABLE session_devices DROP COLUMN IF EXISTS approval_status
	`.execute(db);
}
