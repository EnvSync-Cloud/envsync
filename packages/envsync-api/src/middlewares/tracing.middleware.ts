import { SpanKind, SpanStatusCode, context, propagation } from "@opentelemetry/api";
import { logs, SeverityNumber } from "@opentelemetry/api-logs";
import type { MiddlewareHandler } from "hono";

import { apiResponseLogger } from "@/libs/logger";
import { getTracer } from "@/libs/telemetry";
import { telemetryHttpUrl } from "@/libs/telemetry/http-url";
import {
	currentAttributionAttributes,
	runWithTraceAttributionStore,
} from "@/libs/telemetry/span-attribution";
import { httpRequestDuration } from "@/libs/telemetry/metrics";

function otelLoggerName() {
	return process.env.OTEL_SERVICE_NAME || "envsync-api";
}

function ctxString(ctx: { get: (key: never) => unknown }, key: string): string | undefined {
	const value = (ctx.get as (k: string) => unknown)(key);
	return typeof value === "string" && value.trim() ? value : undefined;
}

/**
 * Root HTTP server span for every non-OPTIONS request. Initializes the
 * request attribution store so auth/MCP can stamp actor and org IDs on this
 * span and on later child spans.
 */
export function httpTracingMiddleware(): MiddlewareHandler {
	return async (ctx, next) => {
		const tracer = getTracer();
		const method = ctx.req.method;
		const url = new URL(ctx.req.url);
		const path = url.pathname;
		const safeHttpUrl = telemetryHttpUrl(ctx.req.url);

		if (method === "OPTIONS") {
			await next();
			return;
		}

		const parentContext = propagation.extract(context.active(), ctx.req.raw.headers, {
			get(carrier, key) {
				return (carrier as Headers).get(key) ?? undefined;
			},
			keys(carrier) {
				const headers = carrier as Headers;
				const result: string[] = [];
				headers.forEach((_v, k) => result.push(k));
				return result;
			},
		});

		await context.with(parentContext, async () => {
			await tracer.startActiveSpan(
				`${method} ${path}`,
				{
					kind: SpanKind.SERVER,
					attributes: {
						"http.method": method,
						"http.url": safeHttpUrl,
						"url.path": path,
						"http.target": path,
					},
				},
				async span => {
					await runWithTraceAttributionStore(async () => {
						const start = performance.now();
						try {
							await next();
							const status = ctx.res.status;
							span.setAttribute("http.status_code", status);
							span.setAttribute("http.route", ctx.req.routePath ?? path);
							span.setStatus({ code: status >= 400 ? SpanStatusCode.ERROR : SpanStatusCode.OK });
						} catch (error) {
							span.setStatus({
								code: SpanStatusCode.ERROR,
								message: error instanceof Error ? error.message : String(error),
							});
							if (error instanceof Error) {
								span.recordException(error);
							}
							throw error;
						} finally {
							const duration = performance.now() - start;
							const route = ctx.req.routePath ?? path;
							const status = ctx.res.status;
							const attribution = currentAttributionAttributes();
							span.setAttributes(attribution);

							httpRequestDuration.record(duration, {
								"http.method": method,
								"http.route": route,
								"http.status_code": status,
							});

							const orgName = ctxString(ctx, "org_name");
							const roleName = ctxString(ctx, "role_name");
							const otelLogger = logs.getLogger(otelLoggerName());
							otelLogger.emit({
								severityNumber:
									status >= 500
										? SeverityNumber.ERROR
										: status >= 400
											? SeverityNumber.WARN
											: SeverityNumber.INFO,
								severityText: status >= 500 ? "ERROR" : status >= 400 ? "WARN" : "INFO",
								body: `${method} ${route} ${status} ${duration.toFixed(1)}ms`,
								attributes: {
									"http.method": method,
									"http.route": route,
									"http.status_code": status,
									"http.duration_ms": Math.round(duration),
									"http.url": safeHttpUrl,
									"log.type": "http_request",
									"trace.id": span.spanContext().traceId,
									"span.id": span.spanContext().spanId,
									...attribution,
									...(orgName ? { "envsync.org_name": orgName } : {}),
									...(roleName ? { "envsync.role_name": roleName } : {}),
								},
							});

							apiResponseLogger.info({
								method,
								route,
								status,
								duration_ms: Math.round(duration),
								url: safeHttpUrl,
								...(typeof attribution["envsync.user_id"] === "string"
									? { user_id: attribution["envsync.user_id"] }
									: {}),
								...(typeof attribution["envsync.org_id"] === "string"
									? { org_id: attribution["envsync.org_id"] }
									: {}),
								...(typeof attribution["envsync.actor_type"] === "string"
									? { actor_type: attribution["envsync.actor_type"] }
									: {}),
							});

							span.end();
						}
					});
				},
			);
		});
	};
}
