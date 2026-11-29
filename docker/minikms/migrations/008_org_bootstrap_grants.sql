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
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'org_bootstrap_grants'
          AND column_name = 'session_token'
          AND udt_name = 'text'
    ) THEN
        ALTER TABLE org_bootstrap_grants DROP COLUMN session_token;
    END IF;
END $$;

ALTER TABLE org_bootstrap_grants ADD COLUMN IF NOT EXISTS session_token BYTEA;

-- Record organizations whose admin bootstrap already finished.
-- A stored session token or a session_created audit for the bootstrap admin is that evidence.
-- An organization CA with no session is left out so an incomplete bootstrap can still be retried.
INSERT INTO org_bootstrap_grants (org_id)
SELECT DISTINCT c.org_id
FROM certificates c
INNER JOIN token_registry t ON t.cert_serial = c.serial_number
WHERE c.cert_type = 'member'
  AND c.org_id IS NOT NULL
  AND c.subject_cn = 'bootstrap-admin-' || c.org_id || '@local'
ON CONFLICT (org_id) DO NOTHING;

INSERT INTO org_bootstrap_grants (org_id)
SELECT DISTINCT org_id
FROM kms_audit_log
WHERE action = 'session_created'
  AND actor_id = 'bootstrap-admin-' || org_id
ON CONFLICT (org_id) DO NOTHING;

COMMIT;
