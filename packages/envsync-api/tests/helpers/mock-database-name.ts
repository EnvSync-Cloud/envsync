// cleanupDB truncates every table, so mock tests may only use a disposable test database.

const MOCK_DATABASE_IDENTIFIER = /^[A-Za-z0-9_]+$/;
const TEST_DATABASE_SEGMENT = /(^|_)test($|_)/i;
const ISSUED_TEST_DATABASE = /^acwt_[A-Za-z0-9_]+$/i;

export type MockDatabaseEnv = {
	DATABASE_NAME?: string;
	DATABASE_URL?: string;
};

export function resolveMockDatabaseName(env: MockDatabaseEnv = process.env): string {
	const configured = env.DATABASE_NAME?.trim();
	if (configured) {
		assertSafeMockDatabaseName(configured);
		return configured;
	}

	const databaseUrl = env.DATABASE_URL?.trim();
	if (!databaseUrl) return "envsync_test";

	const name = databaseNameFromUrl(databaseUrl);
	assertSafeMockDatabaseName(name);
	return name;
}

function databaseNameFromUrl(databaseUrl: string): string {
	let parsed: URL;
	try {
		parsed = new URL(databaseUrl);
	} catch {
		throw new Error("Mock tests refuse to ignore a DATABASE_URL that is not a valid URL");
	}

	let name: string;
	try {
		name = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
	} catch {
		throw new Error("Mock tests refuse to ignore a DATABASE_URL with an undecodable database name");
	}
	if (!name) {
		throw new Error("Mock tests refuse to ignore a DATABASE_URL with no database name");
	}
	return name;
}

function assertSafeMockDatabaseName(name: string): void {
	if (!MOCK_DATABASE_IDENTIFIER.test(name)) {
		throw new Error("Mock tests refuse to use an invalid database name");
	}
	if (!TEST_DATABASE_SEGMENT.test(name) && !ISSUED_TEST_DATABASE.test(name)) {
		throw new Error(`Mock tests refuse to use a non-test database name: '${name}'`);
	}
}
