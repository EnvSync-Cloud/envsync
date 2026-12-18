import { sql, type Kysely } from "kysely";

/**
 * Keep member transcripts when a gateway row is removed.
 * gateway_id becomes null. The conversation and its messages stay.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE byok_conversation
			DROP CONSTRAINT IF EXISTS byok_conversation_gateway_id_fkey
	`.execute(db);
	await sql`
		ALTER TABLE byok_conversation
			ALTER COLUMN gateway_id DROP NOT NULL
	`.execute(db);
	await sql`
		ALTER TABLE byok_conversation
			ADD CONSTRAINT byok_conversation_gateway_id_fkey
			FOREIGN KEY (gateway_id) REFERENCES ai_gateway(id) ON DELETE SET NULL
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	// Rollback only: a detached transcript cannot satisfy the original NOT NULL column.
	await sql`
		DELETE FROM byok_message
		WHERE conversation_id IN (
			SELECT id FROM byok_conversation WHERE gateway_id IS NULL
		)
	`.execute(db);
	await sql`DELETE FROM byok_conversation WHERE gateway_id IS NULL`.execute(db);
	await sql`
		ALTER TABLE byok_conversation
			DROP CONSTRAINT IF EXISTS byok_conversation_gateway_id_fkey
	`.execute(db);
	await sql`
		ALTER TABLE byok_conversation
			ALTER COLUMN gateway_id SET NOT NULL
	`.execute(db);
	await sql`
		ALTER TABLE byok_conversation
			ADD CONSTRAINT byok_conversation_gateway_id_fkey
			FOREIGN KEY (gateway_id) REFERENCES ai_gateway(id) ON DELETE CASCADE
	`.execute(db);
}
