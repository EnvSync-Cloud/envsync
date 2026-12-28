import { sql, type Kysely } from "kysely";

/**
 * Turns in a member BYOK conversation.
 * The provider key stays on ai_gateway. This table stores message text only.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS byok_message (
			id text PRIMARY KEY,
			conversation_id text NOT NULL REFERENCES byok_conversation(id) ON DELETE CASCADE,
			role text NOT NULL CHECK (role IN ('user', 'assistant')),
			body text NOT NULL,
			tool_call jsonb,
			status text NOT NULL CHECK (status IN ('complete', 'incomplete')),
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS byok_message_conversation_created
			ON byok_message (conversation_id, created_at)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS byok_message`.execute(db);
}
