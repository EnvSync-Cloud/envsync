import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		ALTER TABLE org_role
			ADD COLUMN IF NOT EXISTS use_ai_gateway boolean NOT NULL DEFAULT false
	`.execute(db);
	await sql`
		ALTER TABLE org_role
			ADD COLUMN IF NOT EXISTS manage_ai_gateway boolean NOT NULL DEFAULT false
	`.execute(db);
	await sql`
		UPDATE org_role
		SET use_ai_gateway = true, manage_ai_gateway = true
		WHERE is_admin = true OR is_master = true
	`.execute(db);
	await sql`
		UPDATE org_role
		SET use_ai_gateway = true
		WHERE lower(name) = 'manager'
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS ai_gateway (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			app_id text REFERENCES app(id) ON DELETE CASCADE,
			name text NOT NULL,
			provider text NOT NULL,
			base_url text,
			auth_group text,
			step_up_required boolean NOT NULL DEFAULT false,
			allowed_models jsonb NOT NULL DEFAULT '[]'::jsonb,
			key_ciphertext text NOT NULL,
			key_version_id text NOT NULL,
			key_hint text,
			created_by text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS ai_gateway_org
			ON ai_gateway (org_id)
	`.execute(db);
	await sql`
		CREATE UNIQUE INDEX IF NOT EXISTS ai_gateway_org_name
			ON ai_gateway (org_id, name)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS ai_gateway_price (
			id text PRIMARY KEY,
			gateway_id text NOT NULL REFERENCES ai_gateway(id) ON DELETE CASCADE,
			model text NOT NULL,
			input_per_million numeric(18, 6) NOT NULL DEFAULT 0,
			output_per_million numeric(18, 6) NOT NULL DEFAULT 0,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE UNIQUE INDEX IF NOT EXISTS ai_gateway_price_model
			ON ai_gateway_price (gateway_id, model)
	`.execute(db);

	// Metadata only. No prompt or response content column exists, ever.
	await sql`
		CREATE TABLE IF NOT EXISTS ai_gateway_usage (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			gateway_id text REFERENCES ai_gateway(id) ON DELETE SET NULL,
			app_id text,
			env_type_id text,
			identity_type text NOT NULL CHECK (identity_type IN ('user', 'agent', 'machine')),
			identity_id text NOT NULL,
			identity_label text,
			provider text NOT NULL,
			model text NOT NULL,
			input_tokens integer NOT NULL DEFAULT 0,
			output_tokens integer NOT NULL DEFAULT 0,
			latency_ms integer NOT NULL DEFAULT 0,
			status text NOT NULL CHECK (status IN ('ok', 'denied', 'error')),
			decision_reason text,
			estimated_cost numeric(18, 6) NOT NULL DEFAULT 0,
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS ai_gateway_usage_org_created
			ON ai_gateway_usage (org_id, created_at)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS ai_gateway_host_allowlist (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			host text NOT NULL,
			created_by text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE UNIQUE INDEX IF NOT EXISTS ai_gateway_host_allowlist_org_host
			ON ai_gateway_host_allowlist (org_id, host)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS ai_gateway_host_allowlist`.execute(db);
	await sql`DROP TABLE IF EXISTS ai_gateway_usage`.execute(db);
	await sql`DROP TABLE IF EXISTS ai_gateway_price`.execute(db);
	await sql`DROP TABLE IF EXISTS ai_gateway`.execute(db);
	await sql`ALTER TABLE org_role DROP COLUMN IF EXISTS manage_ai_gateway`.execute(db);
	await sql`ALTER TABLE org_role DROP COLUMN IF EXISTS use_ai_gateway`.execute(db);
}
