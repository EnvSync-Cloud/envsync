import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { logger } from "hono/logger";
import { mountModules } from "envsync-kernel";

import { evaluateReadiness } from "@/libs/readiness";
import { csrfMiddleware } from "@/middlewares/csrf.middleware";
import { enterpriseLicenseLockMiddleware } from "@/middlewares/license-lock.middleware";
import { mcpRootHostModules } from "@/modules/core-modules";

import { registerApiErrorHandler } from "./error-handler";

const licenseLock = enterpriseLicenseLockMiddleware([]);
const csrf = csrfMiddleware();

/**
 * MCP root host. Mounts only MCP routes plus health.
 * `/api/*` aliases stay on the main API app.
 */
export async function createMcpApp() {
	const app = new Hono();
	registerApiErrorHandler(app);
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

	await mountModules(app, mcpRootHostModules);
	return app;
}
