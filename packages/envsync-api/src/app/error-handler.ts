import type { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import { AppError, isNoResultError } from "@/libs/errors";
import log, { LogTypes } from "@/libs/logger";

function isHttpException(err: unknown): err is { getResponse: () => Response } {
	if (typeof err !== "object" || err === null) return false;
	const candidate = err as { getResponse?: unknown; status?: unknown };
	return typeof candidate.getResponse === "function" && typeof candidate.status === "number";
}

/** Shared JSON error handler for the API process and the MCP process. */
export function registerApiErrorHandler(app: Hono): void {
	app.onError((err, c) => {
		if (isHttpException(err)) {
			return err.getResponse();
		}

		if (err instanceof AppError) {
			return c.json({ error: err.message, code: err.code }, err.statusCode as ContentfulStatusCode);
		}

		if (isNoResultError(err)) {
			return c.json({ error: "Resource not found", code: "NOT_FOUND" }, 404);
		}

		if (err instanceof SyntaxError || err.message?.includes("JSON Parse error")) {
			return c.json({ error: "Invalid JSON in request body", code: "BAD_REQUEST" }, 400);
		}

		if ((err as { code?: string }).code === "23503") {
			const detail = (err as { detail?: string; message?: string }).detail ?? err.message;
			return c.json({ error: `Foreign key constraint violation: ${detail}`, code: "VALIDATION_ERROR" }, 422);
		}

		log(`Unhandled error: ${err.message}`, LogTypes.ERROR, "GlobalErrorHandler");
		return c.json({ error: "Internal server error" }, 500);
	});
}
