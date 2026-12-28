import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS onboard_sessions (
			id text PRIMARY KEY NOT NULL,
			poll_secret_hash text NOT NULL,
			browser_nonce_hash text,
			email text,
			email_normalized text,
			status text NOT NULL,
			user_code text NOT NULL,
			cli_device_code_hash text,
			cli_client_id text,
			cli_token_url text,
			org_id text,
			user_id text,
			atrium_user_id text,
			org_name text,
			bootstrap_secret_blob text,
			bootstrap_secret_expires_at timestamptz,
			ip_hash text,
			user_agent text,
			expires_at timestamptz NOT NULL,
			completed_at timestamptz,
			last_poll_at timestamptz,
			created_at timestamptz NOT NULL,
			updated_at timestamptz NOT NULL,
			CONSTRAINT onboard_sessions_status_check CHECK (
				status IN (
					'pending_browser',
					'pending_email',
					'pending_otp',
					'pending_org',
					'pending_web_session',
					'pending_cli',
					'completed',
					'expired',
					'denied',
					'failed'
				)
			)
		)
	`.execute(db);

	await sql`CREATE INDEX IF NOT EXISTS onboard_sessions_expires_at_idx ON onboard_sessions (expires_at)`.execute(db);
	await sql`CREATE INDEX IF NOT EXISTS onboard_sessions_email_idx ON onboard_sessions (email_normalized)`.execute(db);
	await sql`CREATE INDEX IF NOT EXISTS onboard_sessions_status_idx ON onboard_sessions (status)`.execute(db);

	await sql`
		CREATE TABLE IF NOT EXISTS signup_otps (
			id text PRIMARY KEY NOT NULL,
			session_id text NOT NULL REFERENCES onboard_sessions (id) ON DELETE CASCADE,
			email_normalized text NOT NULL,
			code_hash text NOT NULL,
			attempts integer NOT NULL DEFAULT 0,
			max_attempts integer NOT NULL DEFAULT 5,
			resend_after timestamptz NOT NULL,
			expires_at timestamptz NOT NULL,
			consumed_at timestamptz,
			created_at timestamptz NOT NULL
		)
	`.execute(db);

	await sql`CREATE INDEX IF NOT EXISTS signup_otps_session_id_idx ON signup_otps (session_id)`.execute(db);
	await sql`CREATE INDEX IF NOT EXISTS signup_otps_email_idx ON signup_otps (email_normalized)`.execute(db);
	await sql`CREATE INDEX IF NOT EXISTS signup_otps_expires_at_idx ON signup_otps (expires_at)`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS signup_otps`.execute(db);
	await sql`DROP TABLE IF EXISTS onboard_sessions`.execute(db);
}
