import { sql, type Kysely } from "kysely";

const INDEX_NAME = /^[a-z_][a-z0-9_]*$/;

/**
 * `CREATE INDEX CONCURRENTLY` that fails leaves an INVALID index behind.
 * A later `IF NOT EXISTS` sees that name and does not rebuild it, so the
 * planner never uses the index. Drop only the invalid one, then create.
 */
export async function dropInvalidIndexIfPresent(db: Kysely<any>, indexName: string): Promise<void> {
	if (!INDEX_NAME.test(indexName)) {
		throw new Error(`Refusing to interpolate index name: ${indexName}`);
	}

	const found = await sql<{ indisvalid: boolean }>`
		SELECT i.indisvalid
		FROM pg_class c
		JOIN pg_index i ON i.indexrelid = c.oid
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = current_schema()
			AND c.relname = ${indexName}
	`.execute(db);
	if (found.rows[0]?.indisvalid !== false) return;

	await sql`DROP INDEX CONCURRENTLY IF EXISTS ${sql.id(indexName)}`.execute(db);
}
