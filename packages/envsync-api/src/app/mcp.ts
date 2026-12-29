import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { logger } from "hono/logger";
import { mountModules } from "envsync-kernel";

import { evaluateReadiness } from "@/libs/readiness";
import { csrfMiddleware } from "@/middlewares/csrf.middleware";
import { enterpriseLicenseLockMiddleware } from "@/middlewares/license-lock.middleware";
import { httpTracingMiddleware } from "@/middlewares/tracing.middleware";
import { mcpRootHostModules } from "@/modules/core-modules";
import oauthDiscoveryRoutes from "@/routes/oauth-discovery.route";
import { mcpOriginMiddleware } from "@/services/mcp/cors";

import { registerApiErrorHandler } from "./error-handler";

const licenseLock = enterpriseLicenseLockMiddleware([]);
const csrf = csrfMiddleware();

/**
 * MCP root host. Mounts MCP routes, OAuth discovery, and health.
 * `/api/*` aliases stay on the main API app.
 */
export async function createMcpApp() {
	const app = new Hono();
	registerApiErrorHandler(app);
	app.use(httpTracingMiddleware());
	app.use(mcpOriginMiddleware("host"));
	app.use(logger());
	app.use(async (ctx, next) => {
		if (ctx.req.path === "/health") {
			await next();
			return;
		}
		await licenseLock(ctx, async () => {
			await csrf(ctx, next);
		});
	});

	app.get("/health", async ctx => {
		const decision = await evaluateReadiness();
		return ctx.json(
			{
				...decision.body,
				surface: "mcp",
			},
			decision.status as ContentfulStatusCode,
		);
	});

	app.route("/", oauthDiscoveryRoutes);
	await mountModules(app, mcpRootHostModules);
	return app;
}
