import type { Hono } from "hono";
import { logger } from "hono/logger";
import { prettyJSON } from "hono/pretty-json";

/**
 * Structured pino request logs already come from the tracing middleware.
 * The Hono stdout logger is only useful while developing.
 */
export function honoRequestLoggerEnabled(nodeEnv: string): boolean {
	return nodeEnv !== "production";
}

/**
 * Production responses stay compact. `?pretty` (or `?pretty=1`) opts in.
 * `?pretty=0|false|no` opts out, including outside production.
 */
export function prettyJsonEnabled(nodeEnv: string, prettyQuery: string | undefined): boolean {
	if (prettyQuery !== undefined) {
		const normalized = prettyQuery.trim().toLowerCase();
		if (normalized === "0" || normalized === "false" || normalized === "no") return false;
		return true;
	}
	return nodeEnv !== "production";
}

export function mountHotPathResponseMiddleware(app: Hono, nodeEnv: string): void {
	if (honoRequestLoggerEnabled(nodeEnv)) {
		app.use(logger());
	}

	// Stock prettyJSON() only indents when ?pretty is present. force keeps
	// non-production responses indented without requiring the query.
	const pretty = prettyJSON({ force: true });
	app.use(async (c, next) => {
		if (!prettyJsonEnabled(nodeEnv, c.req.query("pretty"))) {
			await next();
			return;
		}
		return pretty(c, next);
	});
}
