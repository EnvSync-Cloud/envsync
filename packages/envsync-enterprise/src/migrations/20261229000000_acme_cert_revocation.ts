import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`ALTER TABLE acme_accounts ADD COLUMN IF NOT EXISTS jwk jsonb`.execute(db);
	await sql`ALTER TABLE acme_orders ADD COLUMN IF NOT EXISTS revoked_at timestamptz`.execute(db);
	await sql`ALTER TABLE acme_orders ADD COLUMN IF NOT EXISTS revocation_reason integer`.execute(db);
	await sql`ALTER TABLE acme_orders ADD COLUMN IF NOT EXISTS revoked_by text`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`ALTER TABLE acme_orders DROP COLUMN IF EXISTS revoked_by`.execute(db);
	await sql`ALTER TABLE acme_orders DROP COLUMN IF EXISTS revocation_reason`.execute(db);
	await sql`ALTER TABLE acme_orders DROP COLUMN IF EXISTS revoked_at`.execute(db);
	await sql`ALTER TABLE acme_accounts DROP COLUMN IF EXISTS jwk`.execute(db);
}
