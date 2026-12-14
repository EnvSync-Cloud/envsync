import { expect, test } from "bun:test";

import { resolveMockDatabaseName } from "../helpers/mock-database-name";

const canary = "pw-canary-not-real";

function thrownMessage(readName: () => void): string {
	try {
		readName();
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
	throw new Error("expected resolveMockDatabaseName to throw");
}

test("defaults to envsync_test when no database env is set", () => {
	expect(resolveMockDatabaseName({})).toBe("envsync_test");
	expect(resolveMockDatabaseName({ DATABASE_NAME: "   ", DATABASE_URL: "  " })).toBe(
		"envsync_test",
	);
});

test("keeps a trimmed test database name and prefers it over DATABASE_URL", () => {
	expect(resolveMockDatabaseName({ DATABASE_NAME: "  envsync_test  " })).toBe("envsync_test");
	expect(resolveMockDatabaseName({ DATABASE_NAME: "envsync_e2e_test" })).toBe("envsync_e2e_test");
	expect(resolveMockDatabaseName({ DATABASE_NAME: "my_test_db" })).toBe("my_test_db");
	expect(resolveMockDatabaseName({ DATABASE_NAME: "acwt_jobf_f15789" })).toBe("acwt_jobf_f15789");
	expect(resolveMockDatabaseName({ DATABASE_NAME: "ACWT_JobF_1" })).toBe("ACWT_JobF_1");
	expect(
		resolveMockDatabaseName({
			DATABASE_NAME: "envsync_test",
			DATABASE_URL: `postgres://user:${canary}@db.example/envsync`,
		}),
	).toBe("envsync_test");
});

test("reads only the database name from DATABASE_URL", () => {
	expect(
		resolveMockDatabaseName({
			DATABASE_URL: `postgres://acwt_role:${canary}@127.0.0.1:55433/acwt_jobf_f15789`,
		}),
	).toBe("acwt_jobf_f15789");
	expect(resolveMockDatabaseName({ DATABASE_URL: "postgres://localhost/acwt_job%5F1" })).toBe(
		"acwt_job_1",
	);
	expect(
		resolveMockDatabaseName({
			DATABASE_NAME: "   ",
			DATABASE_URL: "postgres://localhost/envsync_e2e_test",
		}),
	).toBe("envsync_e2e_test");
});

test("refuses production-like database names", () => {
	for (const name of [
		"envsync",
		"ENVSYNC",
		"postgres",
		"template0",
		"template1",
		"atrium",
		"openfga",
		"minikms",
		"dynamic_secrets",
		"production",
		"latest",
	]) {
		expect(() => resolveMockDatabaseName({ DATABASE_NAME: name })).toThrow(
			`Mock tests refuse to use a non-test database name: '${name}'`,
		);
	}

	const message = thrownMessage(() =>
		resolveMockDatabaseName({
			DATABASE_URL: `postgres://envsync:${canary}@db.example:5432/envsync`,
		}),
	);
	expect(message).toBe("Mock tests refuse to use a non-test database name: 'envsync'");
	expect(message).not.toContain(canary);
	expect(message).not.toContain("db.example");
});

test("refuses identifiers that cannot be safely quoted and does not log secrets", () => {
	const cases = [
		{ DATABASE_NAME: `envsync_test"; DROP DATABASE postgres; -- ${canary}` },
		{ DATABASE_NAME: `postgres://user:${canary}@localhost/envsync_test` },
		{ DATABASE_URL: "postgres://localhost/acwt_%22%3Bdrop" },
		{ DATABASE_URL: `not a url ${canary}` },
		{ DATABASE_URL: `postgres://user:${canary}@localhost` },
		{ DATABASE_URL: "postgres://localhost/%E0%A4%A" },
	];

	for (const env of cases) {
		const message = thrownMessage(() => resolveMockDatabaseName(env));
		expect(message).not.toContain(canary);
		expect(message).not.toContain("DROP DATABASE");
		expect(message).not.toContain("postgres://");
		expect(message).not.toContain("%E0");
	}
});
