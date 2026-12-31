import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, test } from "bun:test";

import * as hotPathMigration from "@/libs/db/migrations/20261230120000_hot_path_indexes";
import { migrationDisablesTransactions } from "@/libs/db/migration-runner";

const migrationPath = path.resolve(
	import.meta.dir,
	"../../src/libs/db/migrations/20261230120000_hot_path_indexes.ts",
);
const schemaPath = path.resolve(import.meta.dir, "../../src/types/db.d.ts");

type IndexStatement = {
	name: string;
	table: string;
	columns: string[];
	where: string | null;
};

function interfaceBody(source: string, name: string): string {
	const marker = `export interface ${name} `;
	const start = source.indexOf(marker);
	if (start < 0) throw new Error(`Missing interface ${name}`);
	const brace = source.indexOf("{", start);
	let depth = 0;
	for (let index = brace; index < source.length; index += 1) {
		const char = source[index];
		if (char === "{") depth += 1;
		else if (char === "}") {
			depth -= 1;
			if (depth === 0) return source.slice(brace + 1, index);
		}
	}
	throw new Error(`Unbalanced interface ${name}`);
}

function columnNames(body: string): Set<string> {
	const columns = new Set<string>();
	for (const match of body.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)\??:/gm)) {
		const name = match[1];
		if (name) columns.add(name);
	}
	return columns;
}

function schemaColumns(schema: string): Map<string, Set<string>> {
	const database = interfaceBody(schema, "BaseDatabase");
	const base = columnNames(interfaceBody(schema, "BaseTable"));
	const tables = new Map<string, Set<string>>();
	for (const match of database.matchAll(/^\s*([a-z0-9_]+):\s*([A-Za-z0-9_]+);/gm)) {
		const table = match[1];
		const typeName = match[2];
		if (!table || !typeName) continue;
		const body = interfaceBody(schema, typeName);
		const header = schema.slice(schema.indexOf(`export interface ${typeName} `), schema.indexOf("{", schema.indexOf(`export interface ${typeName} `)));
		const columns = columnNames(body);
		if (header.includes("extends BaseTable")) {
			for (const column of base) columns.add(column);
		}
		tables.set(table, columns);
	}
	return tables;
}

function indexStatements(source: string): IndexStatement[] {
	const statements: IndexStatement[] = [];
	const pattern = /CREATE INDEX CONCURRENTLY IF NOT EXISTS ([a-z0-9_]+)\s+ON ([a-z0-9_]+)\s*\(([^)]+)\)(\s+WHERE\s+[^`]+?)?(?=\s*`)/g;
	for (const match of source.matchAll(pattern)) {
		const name = match[1];
		const table = match[2];
		const columnList = match[3];
		if (!name || !table || !columnList) continue;
		statements.push({
			name,
			table,
			columns: columnList.split(",").map(column => column.trim().replace(/\s+DESC$/i, "")),
			where: match[4]?.replace(/\s+/g, " ").trim().replace(/^WHERE\s+/i, "") ?? null,
		});
	}
	return statements;
}

describe("hot-path index migration", () => {
	const source = readFileSync(migrationPath, "utf8");
	const indexes = indexStatements(source);
	const tables = schemaColumns(readFileSync(schemaPath, "utf8"));

	test("creates concurrent indexes outside the migration transaction", () => {
		expect(hotPathMigration.disableTransactions).toBe(true);
		expect(migrationDisablesTransactions(hotPathMigration)).toBe(true);
		expect(source.includes("export const disableTransactions = true")).toBe(true);
		expect(source.includes("CREATE INDEX IF NOT EXISTS")).toBe(false);
		expect(source.includes("CREATE INDEX CONCURRENTLY IF NOT EXISTS")).toBe(true);
		expect(source.match(/CREATE INDEX CONCURRENTLY IF NOT EXISTS/g)?.length).toBe(12);
		expect(source.match(/DROP INDEX CONCURRENTLY IF EXISTS/g)?.length).toBe(12);
		expect(source.includes("dropInvalidIndexIfPresent")).toBe(true);

		expect(indexes.map(index => index.name)).toEqual([
			"audit_log_org_created_idx",
			"audit_log_org_chain_head_idx",
			"audit_log_org_action_created_idx",
			"audit_log_org_user_created_idx",
			"secret_store_pit_scope_created_idx",
			"secret_store_pit_change_created_idx",
			"env_store_pit_scope_created_idx",
			"env_store_pit_change_created_idx",
			"change_request_org_status_created_idx",
			"api_keys_org_active_idx",
			"users_org_active_login_idx",
			"service_tokens_org_created_idx",
		]);

		for (const index of indexes) {
			const columns = tables.get(index.table);
			expect(columns, index.table).toBeDefined();
			for (const column of index.columns) {
				expect(columns?.has(column), `${index.table}.${column}`).toBe(true);
			}
			expect(source.includes(`DROP INDEX CONCURRENTLY IF EXISTS ${index.name}`)).toBe(true);
			expect(source.includes(`createConcurrentIndex(db, "${index.name}"`)).toBe(true);
		}

		const chain = indexes.find(index => index.name === "audit_log_org_chain_head_idx");
		expect(chain?.columns).toEqual(["org_id", "created_at"]);
		expect(chain?.where).toBe("entry_hash IS NOT NULL");
		expect(tables.get("audit_log")?.has("entry_hash")).toBe(true);

		expect(indexes.find(index => index.name === "secret_store_pit_scope_created_idx")?.columns).toEqual([
			"org_id",
			"app_id",
			"env_type_id",
			"created_at",
		]);
		expect(indexes.find(index => index.name === "env_store_pit_scope_created_idx")?.columns).toEqual([
			"org_id",
			"app_id",
			"env_type_id",
			"created_at",
		]);
		expect(indexes.find(index => index.name === "secret_store_pit_change_created_idx")?.columns).toEqual([
			"secret_store_pit_id",
			"created_at",
		]);
		expect(indexes.find(index => index.name === "env_store_pit_change_created_idx")?.columns).toEqual([
			"env_store_pit_id",
			"created_at",
		]);
		expect(indexes.find(index => index.name === "service_tokens_org_created_idx")?.columns).toEqual([
			"org_id",
			"created_at",
		]);
		expect(tables.get("service_tokens")?.has("is_active")).toBe(false);
		expect(source.includes("service_tokens (org_id, is_active")).toBe(false);
	});
});
