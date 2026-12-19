// Mock tests connect with DATABASE_HOST, then migrate and truncate that server.
// Only loopback and a Docker Compose service name (one DNS label, such as "postgres") are allowed.

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const DOCKER_SERVICE_NAME = /^[a-z0-9](?:[a-z0-9_-]{0,62})$/;
// getaddrinfo accepts these as IPv4 (134744072 is 8.8.8.8). They also match a service label.
const NUMERIC_IPV4 = /^(?:0x[0-9a-f]+|\d+)$/i;

export function assertLocalMockDatabaseHost(host: string): void {
	const normalized = host.trim().toLowerCase();
	if (LOOPBACK_HOSTS.has(normalized)) return;
	if (NUMERIC_IPV4.test(normalized) || !DOCKER_SERVICE_NAME.test(normalized)) {
		throw new Error("Mock tests refuse to use a remote database host");
	}
}
