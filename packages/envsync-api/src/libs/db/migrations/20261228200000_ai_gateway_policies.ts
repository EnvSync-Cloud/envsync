import { sql, type Kysely } from "kysely";

/**
 * First-class AI gateway policies: per-source budget/token limits, model
 * allowlists, PII redaction, and optional prompt capture.
 *
 * Prompt text lives on `ai_gateway_prompt_capture` (never on `ai_gateway_usage`)
 * so usage stays metadata-only. Captures are bounded and expire.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS ai_gateway_policy (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			gateway_id text NOT NULL REFERENCES ai_gateway(id) ON DELETE CASCADE,
			name text NOT NULL,
			description text,
			enabled boolean NOT NULL DEFAULT true,
			source_scope text NOT NULL DEFAULT 'all'
				CHECK (source_scope IN ('all', 'roles', 'agents')),
			source_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
			allowed_models jsonb NOT NULL DEFAULT '[]'::jsonb,
			group_budget_limit numeric(18, 6),
			individual_budget_limit numeric(18, 6),
			budget_reset_days integer NOT NULL DEFAULT 30
				CHECK (budget_reset_days >= 1 AND budget_reset_days <= 365),
			group_token_limit bigint,
			individual_token_limit bigint,
			token_reset_days integer NOT NULL DEFAULT 1
				CHECK (token_reset_days >= 1 AND token_reset_days <= 365),
			pii_redaction_enabled boolean NOT NULL DEFAULT false,
			pii_redaction_mode text NOT NULL DEFAULT 'redact'
				CHECK (pii_redaction_mode IN ('redact', 'block')),
			prompt_capture_enabled boolean NOT NULL DEFAULT false,
			prompt_capture_retention_days integer NOT NULL DEFAULT 30
				CHECK (prompt_capture_retention_days >= 1 AND prompt_capture_retention_days <= 365),
			created_by text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS ai_gateway_policy_org_gateway
			ON ai_gateway_policy (org_id, gateway_id)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS ai_gateway_prompt_capture (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			gateway_id text REFERENCES ai_gateway(id) ON DELETE SET NULL,
			policy_id text REFERENCES ai_gateway_policy(id) ON DELETE SET NULL,
			usage_id text REFERENCES ai_gateway_usage(id) ON DELETE SET NULL,
			identity_id text,
			model text NOT NULL,
			prompt_text text NOT NULL,
			response_summary text,
			expires_at timestamptz NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS ai_gateway_prompt_capture_org_policy
			ON ai_gateway_prompt_capture (org_id, policy_id)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS ai_gateway_prompt_capture_expires
			ON ai_gateway_prompt_capture (expires_at)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS ai_gateway_prompt_capture`.execute(db);
	await sql`DROP INDEX IF EXISTS ai_gateway_policy_org_gateway`.execute(db);
	await sql`DROP TABLE IF EXISTS ai_gateway_policy`.execute(db);
}
