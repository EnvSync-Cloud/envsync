import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS broker_install_key (
			id text PRIMARY KEY,
			key_b64 text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS broker_service (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			name text NOT NULL,
			kind text NOT NULL CHECK (kind IN ('http', 'ai')),
			base_url text NOT NULL,
			auth_type text NOT NULL CHECK (auth_type IN ('bearer', 'header', 'basic', 'none')),
			header_name text,
			header_prefix text,
			sealed_credential text,
			credential_hint text,
			path_prefix text NOT NULL DEFAULT '/',
			allowed_methods text NOT NULL DEFAULT 'GET,POST,PUT,PATCH,DELETE',
			allowed_models text NOT NULL DEFAULT '',
			price_in_per_million text NOT NULL DEFAULT '0.0000',
			price_out_per_million text NOT NULL DEFAULT '0.0000',
			auth_group text NOT NULL DEFAULT '',
			step_up_required boolean NOT NULL DEFAULT false,
			enabled boolean NOT NULL DEFAULT true,
			created_by text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS broker_service_org ON broker_service (org_id, kind)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS broker_bundle (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			name text NOT NULL,
			created_by text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS broker_bundle_org ON broker_bundle (org_id)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS broker_bundle_service (
			bundle_id text NOT NULL REFERENCES broker_bundle(id) ON DELETE CASCADE,
			service_id text NOT NULL REFERENCES broker_service(id) ON DELETE CASCADE,
			PRIMARY KEY (bundle_id, service_id)
		)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS broker_session (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			bundle_id text NOT NULL REFERENCES broker_bundle(id) ON DELETE CASCADE,
			token_hash text NOT NULL UNIQUE,
			label text NOT NULL DEFAULT '',
			subject_user_id text,
			subject_agent_id text,
			expires_at timestamptz NOT NULL,
			step_up_until timestamptz,
			revoked_at timestamptz,
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS broker_session_org ON broker_session (org_id, expires_at)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS step_up_grant (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			token_hash text NOT NULL UNIQUE,
			subject_kind text NOT NULL CHECK (subject_kind IN ('broker_session', 'mcp_agent')),
			subject_id text NOT NULL,
			expires_at timestamptz NOT NULL,
			created_by text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS step_up_grant_subject
			ON step_up_grant (org_id, subject_kind, subject_id, expires_at)
	`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS broker_call_log (
			id text PRIMARY KEY,
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			session_id text,
			service_id text,
			actor_label text NOT NULL DEFAULT '',
			auth_group text NOT NULL DEFAULT '',
			kind text NOT NULL CHECK (kind IN ('http', 'ai')),
			method text NOT NULL,
			path text NOT NULL,
			status_code integer,
			decision text NOT NULL CHECK (decision IN ('allowed', 'denied')),
			reason text NOT NULL DEFAULT '',
			provider_name text NOT NULL DEFAULT '',
			model text NOT NULL DEFAULT '',
			tokens_in integer NOT NULL DEFAULT 0,
			tokens_out integer NOT NULL DEFAULT 0,
			cost_usd text NOT NULL DEFAULT '0.0000',
			duration_ms integer NOT NULL DEFAULT 0,
			created_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS broker_call_log_org_time
			ON broker_call_log (org_id, created_at DESC)
	`.execute(db);
	await sql`
		CREATE INDEX IF NOT EXISTS broker_call_log_session
			ON broker_call_log (session_id, created_at)
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS broker_call_log`.execute(db);
	await sql`DROP TABLE IF EXISTS step_up_grant`.execute(db);
	await sql`DROP TABLE IF EXISTS broker_session`.execute(db);
	await sql`DROP TABLE IF EXISTS broker_bundle_service`.execute(db);
	await sql`DROP TABLE IF EXISTS broker_bundle`.execute(db);
	await sql`DROP TABLE IF EXISTS broker_service`.execute(db);
	await sql`DROP TABLE IF EXISTS broker_install_key`.execute(db);
}
