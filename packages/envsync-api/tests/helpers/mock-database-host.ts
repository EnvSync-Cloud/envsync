// Mock tests connect with DATABASE_HOST, then migrate and truncate that server.
// Only loopback and a Docker Compose service name (one DNS label, such as "postgres") are allowed.

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const DOCKER_SERVICE_NAME = /^[a-z0-9](?:[a-z0-9_-]{0,62})$/;

export function assertLocalMockDatabaseHost(host: string): void {
	const normalized = host.trim().toLowerCase();
	if (LOOPBACK_HOSTS.has(normalized) || DOCKER_SERVICE_NAME.test(normalized)) return;
	throw new Error("Mock tests refuse to use a remote database host");
}
