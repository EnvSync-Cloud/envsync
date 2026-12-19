import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, test } from "bun:test";

import { migrationCommandOutcome } from "../../scripts/migration-command-result";

describe("migration command result", () => {
	test("prints Error.message inside results and fails the command", () => {
		const error = new Error(
			"corrupted migrations: expected previously executed migration 035_session_devices to be at index 40 but 035_agent_vault was found in its place",
		);
		expect(JSON.parse(JSON.stringify(error))).toEqual({});
		const outcome = migrationCommandOutcome({ error, results: undefined });
		expect(outcome.ok).toBe(false);
		expect(outcome.exitCode).toBe(1);
		const parsed = JSON.parse(JSON.stringify({ ok: outcome.ok, results: outcome.results })) as {
			ok: boolean;
			results: { error: string; results: unknown[] };
		};
		expect(parsed.ok).toBe(false);
		expect(parsed.results.error).toContain("035_session_devices");
		expect(parsed.results.error).toContain("035_agent_vault");
		expect(parsed.results.results).toEqual([]);
	});

	test("stringifies a non-Error migration failure", () => {
		const outcome = migrationCommandOutcome({ error: "migrate_to failed" });
		expect(outcome.exitCode).toBe(1);
		expect((outcome.results as { error: string }).error).toBe("migrate_to failed");
	});

	test("keeps a successful Kysely result successful", () => {
		const response = {
			results: [{ migrationName: "050_agent_vault", direction: "Up", status: "Success" }],
		};
		const outcome = migrationCommandOutcome(response);
		expect(outcome.ok).toBe(true);
		expect(outcome.exitCode).toBe(0);
		expect(outcome.results).toBe(response);
		expect(JSON.parse(JSON.stringify(outcome.results))).toEqual(response);
	});

	test("latest, step, and migrate_to use the failure outcome and a non-zero exit", () => {
		const source = readFileSync(path.join(import.meta.dir, "../../scripts/migrate.ts"), "utf8");
		expect(source).toContain("migrationCommandOutcome");
		expect(source).toContain("process.exitCode = outcome.exitCode");
		for (const command of ["latest", "step", "migrate_to"]) {
			const marker = `case "${command}":`;
			const start = source.indexOf(marker);
			expect(start).toBeGreaterThan(-1);
			const next = source.indexOf("case ", start + marker.length);
			const block = source.slice(start, next);
			expect(block).toContain("finishMigrationCommand");
		}
	});
});
