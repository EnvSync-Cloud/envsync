import { sql, type Kysely } from "kysely";

const currentTypes = ["postgres", "mysql", "aws-iam", "azure-sp", "mongodb"];
const previousTypes = ["postgres", "mysql", "aws-iam", "azure-sp"];

function checkSql(types: string[]) {
	const list = types.map((type) => `'${type}'`).join(", ");
	return `CHECK (engine_type IN (${list}))`;
}

export async function up(db: Kysely<any>): Promise<void> {
	await sql`ALTER TABLE rotation_policies DROP CONSTRAINT IF EXISTS rotation_policies_engine_type_check`.execute(db);
	await sql.raw(
		`ALTER TABLE rotation_policies ADD CONSTRAINT rotation_policies_engine_type_check ${checkSql(currentTypes)}`,
	).execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
	await sql`ALTER TABLE rotation_policies DROP CONSTRAINT IF EXISTS rotation_policies_engine_type_check`.execute(db);
	await sql.raw(
		`ALTER TABLE rotation_policies ADD CONSTRAINT rotation_policies_engine_type_check ${checkSql(previousTypes)}`,
	).execute(db);
}
