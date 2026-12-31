import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, test } from "bun:test";

import { dropInvalidIndexIfPresent } from "@/libs/db/concurrent-index";
import {
	migrationHistoryError,
	needsLegacyAuditOutboxBackfill,
	pendingUpNames,
	runUpNames,
} from "@/libs/db/migration-runner";

const runnerPath = path.resolve(import.meta.dir, "../../src/libs/db/migration-runner.ts");
const dbPath = path.resolve(import.meta.dir, "../../src/libs/db/index.ts");

describe("transaction-aware migration runner", () => {
	test("runs concurrent migrations outside Kysely's transaction and keeps the rest transactional", async () => {
		const transactional: string[] = [];
		const outside: string[] = [];
		const result = await runUpNames(
			["001_schema", "20261230120000_hot_path_indexes", "003_later"],
			name => name === "20261230120000_hot_path_indexes",
			async name => {
				transactional.push(name);
				const names = name === "001_schema" ? ["001_schema"] : ["003_later"];
				return {
					results: names.map(migrationName => ({
						migrationName,
						direction: "Up" as const,
						status: "Success" as const,
					})),
				};
			},
			async name => {
				outside.push(name);
			},
		);

		expect(transactional).toEqual(["001_schema", "003_later"]);
		expect(outside).toEqual(["20261230120000_hot_path_indexes"]);
		expect(result.error).toBeUndefined();
		expect(result.results?.map(item => item.migrationName)).toEqual([
			"001_schema",
			"20261230120000_hot_path_indexes",
			"003_later",
		]);
	});

	test("stops later migrations when a concurrent migration fails", async () => {
		let migrated = false;
		const result = await runUpNames(
			["20261230120000_hot_path_indexes", "003_later"],
			name => name.startsWith("20261230120000"),
			async () => {
				migrated = true;
				return { results: [] };
			},
			async () => {
				throw new Error("index build failed");
			},
		);

		expect(migrated).toBe(false);
		expect(result.error).toBeInstanceOf(Error);
		expect((result.error as Error).message).toBe("index build failed");
		expect(result.results?.map(item => [item.migrationName, item.status])).toEqual([
			["20261230120000_hot_path_indexes", "Error"],
			["003_later", "NotExecuted"],
		]);
	});

	test("does not start a concurrent migration when an earlier transactional migration fails", async () => {
		let outside = false;
		const result = await runUpNames(
			["001_schema", "20261230120000_hot_path_indexes"],
			name => name.startsWith("20261230120000"),
			async () => ({
				error: new Error("ddl failed"),
				results: [{ migrationName: "001_schema", direction: "Up", status: "Error" }],
			}),
			async () => {
				outside = true;
			},
		);

		expect(outside).toBe(false);
		expect((result.error as Error).message).toBe("ddl failed");
		expect(result.results?.map(item => [item.migrationName, item.status])).toEqual([
			["001_schema", "Error"],
			["20261230120000_hot_path_indexes", "NotExecuted"],
		]);
	});

	test("selects one pending step without skipping a later concurrent migration", () => {
		const infos = [
			{ name: "001_schema", executedAt: new Date("2026-01-01T00:00:00.000Z") },
			{ name: "002_pending" },
			{ name: "20261230120000_hot_path_indexes" },
		];
		expect(pendingUpNames(infos, null, 1)).toEqual(["002_pending"]);
		expect(pendingUpNames(infos, "20261230120000_hot_path_indexes", null)).toEqual([
			"002_pending",
			"20261230120000_hot_path_indexes",
		]);
	});

	test("does not disable transactions for every migration", () => {
		const runner = readFileSync(runnerPath, "utf8");
		const db = readFileSync(dbPath, "utf8");
		expect(runner.includes("new Migrator({ db, provider })")).toBe(true);
		expect(runner.includes("disableTransactions:")).toBe(false);
		expect(db.includes("disableTransactions")).toBe(false);
		expect(runner.includes("connection().execute")).toBe(true);
		expect(runner.includes("pg_advisory_lock")).toBe(true);
		expect(runner.includes("pg_advisory_unlock")).toBe(true);
		expect(runner.includes("set_config('statement_timeout', '0', false)")).toBe(true);
	});

	test("reports an executed migration whose file is gone", () => {
		expect(migrationHistoryError(
			["001_schema", "20261230120000_hot_path_indexes"],
			["001_schema", "20261230120000_audit_outbox"],
		)).toBe("corrupted migrations: previously executed migration 20261230120000_audit_outbox is missing");
		expect(migrationHistoryError(
			["001_schema", "20261230120000_hot_path_indexes"],
			["001_schema"],
		)).toBeNull();
	});

	test("refuses to interpolate an unsafe index name", async () => {
		await expect(dropInvalidIndexIfPresent({} as never, "audit_log;drop")).rejects.toThrow(
			"Refusing to interpolate index name",
		);
	});

	test("keeps the audit outbox inside the transactional batch and the hot-path indexes outside it", async () => {
		const transactional: string[] = [];
		const outside: string[] = [];
		const result = await runUpNames(
			[
				"20261229000000_acme_cert_revocation",
				"20261230120000_audit_outbox",
				"20261230120000_hot_path_indexes",
			],
			name => name === "20261230120000_hot_path_indexes",
			async name => {
				transactional.push(name);
				return {
					results: [{
						migrationName: name,
						direction: "Up" as const,
						status: "Success" as const,
					}],
				};
			},
			async name => {
				outside.push(name);
			},
		);

		expect(transactional).toEqual(["20261230120000_audit_outbox"]);
		expect(outside).toEqual(["20261230120000_hot_path_indexes"]);
		expect(result.error).toBeUndefined();
		expect(result.results?.map(item => item.migrationName)).toEqual([
			"20261230120000_audit_outbox",
			"20261230120000_hot_path_indexes",
		]);
	});

	test("backfills the outbox only when hot-path indexes were recorded first", () => {
		const files = [
			"001_schema",
			"20261230120000_audit_outbox",
			"20261230120000_hot_path_indexes",
		];
		expect(needsLegacyAuditOutboxBackfill(files, ["001_schema", "20261230120000_hot_path_indexes"])).toBe(true);
		expect(needsLegacyAuditOutboxBackfill(files, [
			"001_schema",
			"20261230120000_audit_outbox",
			"20261230120000_hot_path_indexes",
		])).toBe(false);
		expect(needsLegacyAuditOutboxBackfill(files, ["001_schema", "20261230120000_audit_outbox"])).toBe(false);
		expect(needsLegacyAuditOutboxBackfill(
			["001_schema", "20261230120000_hot_path_indexes"],
			["001_schema", "20261230120000_hot_path_indexes"],
		)).toBe(false);
		expect(migrationHistoryError(files, [
			"001_schema",
			"20261230120000_audit_outbox",
			"20261230120000_hot_path_indexes",
		])).toBeNull();
		expect(migrationHistoryError(files, ["001_schema", "20261230120000_hot_path_indexes"])).toContain(
			"20261230120000_audit_outbox",
		);
	});
});
