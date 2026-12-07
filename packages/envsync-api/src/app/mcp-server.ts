import { bootOrExit, enableStartupReadinessGate } from "@/libs/readiness";
import { config } from "@/utils/env";

import { createMcpApp } from "./mcp";

/** `MCP_PORT` when set, otherwise the API `PORT`. `0` asks the runtime for a free port. */
export function mcpListenPort(env: NodeJS.ProcessEnv = process.env, fallback = config.PORT): number {
	const raw = env.MCP_PORT?.trim() ? env.MCP_PORT : fallback;
	const port = Number(raw);
	if (!Number.isInteger(port) || port < 0 || port > 65535) {
		throw new Error("MCP_PORT must be a TCP port");
	}
	return port;
}

/**
 * Listen, then wait for the same dependencies as the API.
 * `/health` stays unavailable until that boot finishes.
 */
export async function serveMcp(options?: {
	port?: number;
	hostname?: string;
	boot?: () => Promise<void>;
}) {
	enableStartupReadinessGate();
	const app = await createMcpApp();
	const server = Bun.serve({
		fetch: app.fetch.bind(app),
		port: options?.port ?? mcpListenPort(),
		hostname: options?.hostname ?? "0.0.0.0",
		idleTimeout: 255,
	});

	await bootOrExit(code => {
		void server.stop(true);
		process.exit(code);
	}, options?.boot);

	return server;
}
