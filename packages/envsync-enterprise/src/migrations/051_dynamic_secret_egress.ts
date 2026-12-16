import { sql, type Kysely } from "kysely";

import { normalizeEgressHost } from "../services/egress.service";

/**
 * Org egress allowlist for dynamic-secret and rotation dials.
 *
 * Hosts already stored on dynamic secret engines and rotation policies are
 * grandfathered so existing configurations keep dialing: a stored host becomes
 * an allowlist row written by this migration. Hosts added after the migration
 * need an explicit row plus step-up (`org_egress_allowlist` writes).
 *
 * Named 051_dynamic_secret_egress so it runs after 050_agent_vault, which adds
 * rotation_policies.connection_config_encrypted. Do not renumber it in front of
 * an already-executed migration such as 036_minikms_org_sessions.
 *
 * Rotation connection configs are sealed envelopes; the host inside a sealed
 * row is read through miniKMS here so the grandfathering is complete. A row
 * that cannot be read is skipped and simply needs an explicit row later.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await sql`
		CREATE TABLE IF NOT EXISTS org_egress_allowlist (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			org_id text NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
			host text NOT NULL,
			created_by text,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`.execute(db);

	await sql`
		CREATE UNIQUE INDEX IF NOT EXISTS idx_org_egress_allowlist_org_host
			ON org_egress_allowlist (org_id, host)
	`.execute(db);

	const insertHost = async (orgId: string, host: string) => {
		// Same key the dial check uses. A host that is not a hostname is
		// skipped so one stored row cannot fail the migration. A blocked
		// canonical host is still inserted; the dial refuses it later.
		let normalized: string;
		try {
			normalized = normalizeEgressHost(host);
		} catch {
			return;
		}
		await sql`
			INSERT INTO org_egress_allowlist (org_id, host, created_by)
			VALUES (${orgId}, ${normalized}, 'migration')
			ON CONFLICT DO NOTHING
		`.execute(db);
	};

	// Dynamic secret engines store the dial host in the clear.
	const engines = await sql<{ org_id: string; host: string | null }>`
		SELECT org_id, config->>'host' AS host FROM dynamic_secret_engines
	`.execute(db);
	for (const row of engines.rows) {
		if (row.host) await insertHost(row.org_id, row.host);
	}

	// Rotation policies keep the whole connection config sealed. Read the host
	// from plaintext legacy rows directly, and open envelopes through miniKMS.
	const rotations = await sql<{ id: string; org_id: string; stored: unknown }>`
		SELECT id, org_id, connection_config_encrypted AS stored FROM rotation_policies
	`.execute(db);
	for (const row of rotations.rows) {
		const host = await readRotationHost(row.id, row.org_id, row.stored);
		if (host) await insertHost(row.org_id, host);
	}
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TABLE IF EXISTS org_egress_allowlist`.execute(db);
}

async function readRotationHost(policyId: string, orgId: string, stored: unknown): Promise<string | null> {
	let parsed: unknown = stored;
	if (typeof stored === "string") {
		try {
			parsed = JSON.parse(stored);
		} catch {
			return null;
		}
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
	const record = parsed as Record<string, unknown>;
	const plainHost = typeof record.host === "string" ? record.host : null;
	if (plainHost) return plainHost;
	if (!("ciphertext" in record)) return null;

	// Envelope: open it with the same AAD the rotation service writes under.
	// A failure leaves the row needing an explicit allowlist entry; it never
	// blocks the migration.
	try {
		const { isCredentialEnvelope, openJsonCredential } = await import("../services/credential-envelope");
		if (!isCredentialEnvelope(record)) return null;
		const config = await openJsonCredential(orgId, `org:${orgId}:rotation-policy:${policyId}`, record);
		const host = (config as Record<string, unknown> | null)?.host;
		return typeof host === "string" ? host : null;
	} catch {
		return null;
	}
}
