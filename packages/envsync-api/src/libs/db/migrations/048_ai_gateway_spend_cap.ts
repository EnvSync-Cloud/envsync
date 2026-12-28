import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	// Hard spend limit (Cut 15 Dec, Item 6). A null cap denies every call.
	await sql`
		ALTER TABLE ai_gateway
			ADD COLUMN IF NOT EXISTS daily_spend_cap numeric(18, 6)
	`.execute(db);
	// The cap is the per-gateway per-UTC-day sum of estimated_cost.
	await sql`
		CREATE INDEX IF NOT EXISTS ai_gateway_usage_gateway_created
			ON ai_gateway_usage (gateway_id, created_at)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP INDEX IF EXISTS ai_gateway_usage_gateway_created`.execute(db);
	await sql`ALTER TABLE ai_gateway DROP COLUMN IF EXISTS daily_spend_cap`.execute(db);
}
