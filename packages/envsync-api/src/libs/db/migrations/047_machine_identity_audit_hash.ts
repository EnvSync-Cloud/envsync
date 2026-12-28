import { sql, type Kysely } from "kysely";

/**
 * Hash-chain the machine identity audit log and make its rows immutable.
 *
 * `previous_hash` and `entry_hash` chain one entry per org with the same
 * row-lock idea as AuditLogService: the hash input is the ids, path, action,
 * decision, reason, and the previous hash, so a tampered row fails the
 * verify helper. Existing rows predate the chain and keep null hashes.
 *
 * A direct UPDATE or DELETE of an audit row raises. A row reached through the
 * FK ON DELETE CASCADE when an org is removed fires from inside the referential
 * trigger at depth 2 and is exempt, so deleting an org still works while hand
 * edits do not.
 */
export async function up(db: Kysely<any>): Promise<void> {
	await db.schema
		.alterTable("machine_identity_audit")
		.addColumn("previous_hash", "text")
		.execute();

	await db.schema
		.alterTable("machine_identity_audit")
		.addColumn("entry_hash", "text")
		.execute();

	await sql`
		CREATE OR REPLACE FUNCTION machine_identity_audit_immutable() RETURNS trigger AS $$
		BEGIN
			IF pg_trigger_depth() > 1 THEN
				RETURN OLD;
			END IF;
			RAISE EXCEPTION 'machine_identity_audit rows are immutable';
		END;
		$$ LANGUAGE plpgsql
	`.execute(db);

	await sql`
		CREATE TRIGGER machine_identity_audit_no_update
		BEFORE UPDATE ON machine_identity_audit
		FOR EACH ROW EXECUTE FUNCTION machine_identity_audit_immutable()
	`.execute(db);

	await sql`
		CREATE TRIGGER machine_identity_audit_no_delete
		BEFORE DELETE ON machine_identity_audit
		FOR EACH ROW EXECUTE FUNCTION machine_identity_audit_immutable()
	`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`DROP TRIGGER IF EXISTS machine_identity_audit_no_delete ON machine_identity_audit`.execute(db);
	await sql`DROP TRIGGER IF EXISTS machine_identity_audit_no_update ON machine_identity_audit`.execute(db);
	await sql`DROP FUNCTION IF EXISTS machine_identity_audit_immutable()`.execute(db);

	await db.schema
		.alterTable("machine_identity_audit")
		.dropColumn("entry_hash")
		.execute();

	await db.schema
		.alterTable("machine_identity_audit")
		.dropColumn("previous_hash")
		.execute();
}
