import { sql, type Kysely } from "kysely";

/**
 * CLI broker step-up redeems an Atrium device code with the initiating DPoP key.
 * The hash binds that code to the stored challenge. Browser rows leave it null.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE step_up_oauth_state
		ADD COLUMN IF NOT EXISTS device_code_hash text
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`ALTER TABLE step_up_oauth_state DROP COLUMN IF EXISTS device_code_hash`.execute(db);
}
