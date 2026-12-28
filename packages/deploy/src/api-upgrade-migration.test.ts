import { describe, expect, test } from "bun:test";

import {
	apiMigrationCommandFailure,
	migrationProcessFailure,
	pendingMigrationWhileHeadUnchanged,
} from "./api-upgrade-migration";

const pending = [
	{ name: "042_atrium_org_link", executedAt: "2026-01-01T00:00:00.000Z" },
	{ name: "043_token_vault_access", executedAt: null },
	{ name: "050_agent_vault", executedAt: null },
];

describe("API upgrade migration result", () => {
	test("fails when latest reports ok false or a result error", () => {
		expect(apiMigrationCommandFailure({
			ok: false,
			results: { error: "corrupted migrations: expected 035_session_devices" },
		})).toBe("corrupted migrations: expected 035_session_devices");
		expect(apiMigrationCommandFailure({
			ok: false,
			results: {},
		})).toBe("API migration command reported ok: false");
		expect(apiMigrationCommandFailure({
			ok: true,
			results: { error: "migrate_to failed" },
		})).toBe("migrate_to failed");
		expect(apiMigrationCommandFailure({
			ok: true,
			results: { error: { message: "hidden message" } },
		})).toBe("hidden message");
		expect(apiMigrationCommandFailure({
			ok: true,
			results: { error: {} },
		})).toBe("API migration returned an error without a message");
		expect(apiMigrationCommandFailure({
			ok: true,
			currentHead: "049_access_tree_oauth_pending_unique",
			results: { results: [] },
		})).toBeNull();
		expect(apiMigrationCommandFailure({
			ok: true,
			results: { error: "   " },
		})).toBeNull();
	});

	test("fails when the head is unchanged and files on disk outnumber executed migrations", () => {
		expect(pendingMigrationWhileHeadUnchanged({
			beforeHead: "042_atrium_org_link",
			afterHead: "042_atrium_org_link",
			executedMigrations: pending,
		})).toContain("2 migration file(s) on disk are not executed");
		expect(pendingMigrationWhileHeadUnchanged({
			beforeHead: "042_atrium_org_link",
			afterHead: "051_dynamic_secret_egress",
			executedMigrations: pending,
		})).toBeNull();
		expect(pendingMigrationWhileHeadUnchanged({
			beforeHead: "051_dynamic_secret_egress",
			afterHead: "051_dynamic_secret_egress",
			executedMigrations: pending.map(migration => ({ ...migration, executedAt: "2026-01-02T00:00:00.000Z" })),
		})).toBeNull();
		expect(pendingMigrationWhileHeadUnchanged({
			beforeHead: null,
			afterHead: null,
			executedMigrations: [],
		})).toBeNull();
	});

	test("includes the migration message when the process exits non-zero", () => {
		expect(migrationProcessFailure({
			status: 1,
			stdout: "",
			stderr: "",
			parsed: { ok: false, results: { error: "corrupted migrations: 035_agent_vault" } },
			args: ["latest"],
		})).toBe("API migration latest failed: corrupted migrations: 035_agent_vault");
		expect(migrationProcessFailure({
			status: 1,
			stdout: "",
			stderr: "docker: image not found",
			parsed: null,
			args: ["latest"],
		})).toBe("API migration latest failed: docker: image not found");
		expect(migrationProcessFailure({
			status: 0,
			stdout: "",
			stderr: "",
			parsed: { ok: true },
			args: ["head"],
		})).toBeNull();
	});
});
