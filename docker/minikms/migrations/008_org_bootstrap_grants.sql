\set ON_ERROR_STOP on
BEGIN;

CREATE TABLE IF NOT EXISTS org_bootstrap_grants (
    org_id        TEXT PRIMARY KEY,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    session_token BYTEA,
    member_serial TEXT
);

ALTER TABLE org_bootstrap_grants ADD COLUMN IF NOT EXISTS member_serial TEXT;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_attribute
        WHERE attrelid = to_regclass('org_bootstrap_grants')
          AND attname = 'session_token'
          AND atttypid = 'text'::regtype
          AND NOT attisdropped
    ) THEN
        ALTER TABLE org_bootstrap_grants DROP COLUMN session_token;
    END IF;
END $$;

ALTER TABLE org_bootstrap_grants ADD COLUMN IF NOT EXISTS session_token BYTEA;

-- A row here means CreateOrgCA must return the stored session instead of minting another.
-- Organizations without a stored session stay eligible for one new session.

COMMIT;
