import { expect, test } from "bun:test";

import { assertLocalMockDatabaseHost } from "../helpers/mock-database-host";

const canary = "pw-canary-not-real";

function thrownMessage(check: () => void): string {
	try {
		check();
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
	throw new Error("expected assertLocalMockDatabaseHost to throw");
}

test("allows loopback and a docker service name", () => {
	for (const host of [
		"localhost",
		"LOCALHOST",
		"  127.0.0.1  ",
		"::1",
		"[::1]",
		"postgres",
		"db_test",
		"db1",
		"postgres1",
	]) {
		expect(() => assertLocalMockDatabaseHost(host)).not.toThrow();
	}
});

test("refuses remote hosts and does not log the host value", () => {
	const cases = [
		"db.example",
		"192.168.1.10",
		"10.0.0.5",
		"8.8.8.8",
		"host.docker.internal",
		"localhost.localdomain",
		`db.example.${canary}`,
		`postgres://user:${canary}@db.example:5432/envsync_test`,
		"",
		"   ",
		"127.0.0.1:5432",
		"134744072",
		"0x7f000001",
		"0X7F000001",
		"2130706433",
		"017700000001",
	];

	for (const host of cases) {
		const message = thrownMessage(() => assertLocalMockDatabaseHost(host));
		expect(message).toBe("Mock tests refuse to use a remote database host");
		expect(message).not.toContain(canary);
		expect(message).not.toContain("postgres://");
		expect(message).not.toContain("db.example");
		expect(message).not.toContain("192.168");
	}
});
