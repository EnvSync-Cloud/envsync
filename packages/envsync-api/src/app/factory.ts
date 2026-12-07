import { SpanKind, SpanStatusCode, context, propagation } from "@opentelemetry/api";
import { logs, SeverityNumber } from "@opentelemetry/api-logs";
import { Scalar } from "@scalar/hono-api-reference";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { poweredBy } from "hono/powered-by";
import { prettyJSON } from "hono/pretty-json";
import { generateSpecs, uniqueSymbol } from "hono-openapi";
import {
	disambiguateOpenApiOperationIds,
	requireDocumentedRequestBodies,
	type OpenApiDocument,
} from "@/libs/openapi-disambiguate";

import { AppError, isNoResultError } from "@/libs/errors";
import log, { LogTypes, apiResponseLogger } from "@/libs/logger";
import { getTracer } from "@/libs/telemetry";
import { httpRequestDuration } from "@/libs/telemetry/metrics";
import { analyticsContextMiddleware } from "@/middlewares/analytics.middleware";
import { csrfMiddleware } from "@/middlewares/csrf.middleware";
import { enterpriseLicenseLockMiddleware } from "@/middlewares/license-lock.middleware";
import type { ApiSurface } from "@/modules/types";
import {
	MANAGE_API_PREFIX,
	loadApiModules,
	tryRegisterEnterpriseManageModules,
} from "@/modules/load-modules";
import { createApiRoutes } from "@/routes";
import oauthDiscoveryRoutes from "@/routes/oauth-discovery.route";
import { obsProxyRouter, posthogProxyRouter } from "@/routes/telemetry-proxy.route";
import { expandBrowserOrigins } from "@/libs/browser-origins";
import { evaluateReadiness } from "@/libs/readiness";
import { config } from "@/utils/env";
import { version } from "package.json";

/** OpenAPI tag names for routes under `/api/v1/manage` that require Enterprise. */
const ENTERPRISE_MANAGE_OPENAPI_TAGS = [
	"License",
	"Enterprise",
	"OIDC Providers",
	"SAML Providers",
	"SAML SSO",
	"Rotation",
	"Dynamic Secrets",
	"Log Forwarding",
	"Org Features",
	"Enterprise CMK",
] as const;

const ENTERPRISE_MANAGE_TAG_DESCRIPTION =
	"**Only available in Enterprise deployment.** Served at `/api/v1/manage/{module}/...` on this API process (not a separate service).";

function enterpriseManageOpenApiTags() {
	return ENTERPRISE_MANAGE_OPENAPI_TAGS.map(name => ({
		name,
		description: ENTERPRISE_MANAGE_TAG_DESCRIPTION,
	}));
}

const COMPOSED_HANDLER = "__COMPOSED_HANDLER";

/**
 * Hono wraps each handler when a mounted sub-app sets its own onError.
 * That wrapper drops the symbol describeRoute stored on the original handler,
 * so generateSpecs skips the route. Copy the symbol back before building the document.
 */
function restoreWrappedOpenApiHandlers(app: Hono): void {
	for (const route of app.routes) {
		const wrapped = route.handler as unknown as Record<string | symbol, unknown>;
		let current: unknown = wrapped[COMPOSED_HANDLER];
		const seen = new Set<unknown>();
		while (typeof current === "function" && !seen.has(current)) {
			seen.add(current);
			const next = (current as unknown as Record<string, unknown>)[COMPOSED_HANDLER];
			if (typeof next !== "function") break;
			current = next;
		}
		if (
			typeof current === "function" &&
			uniqueSymbol in current &&
			!(uniqueSymbol in wrapped)
		) {
			wrapped[uniqueSymbol] = (current as Record<symbol, unknown>)[uniqueSymbol];
		}
	}
}

function isHttpException(err: unknown): err is { getResponse: () => Response } {
	if (typeof err !== "object" || err === null) return false;
	const candidate = err as { getResponse?: unknown; status?: unknown };
	return typeof candidate.getResponse === "function" && typeof candidate.status === "number";
}

export async function createApiApp(surface: ApiSurface) {
	const app = new Hono();
	const isManagement = surface === "management";
	// Product path is always /api/v1/manage/{module}/... (core process when EE enabled;
	// surface "management" is tests/OpenAPI codegen only — no second process in prod).
	if (!isManagement) {
		await tryRegisterEnterpriseManageModules();
	}
	const manageMounted = loadApiModules("management").length > 0;
	const apiTitle = isManagement ? "EnvSync Management API" : "EnvSync API";
	const productOrigin = config.API_URL || `http://localhost:${config.PORT}`;
	const serverUrl = isManagement
		? config.MANAGEMENT_API_URL || `${productOrigin.replace(/\/$/, "")}/api/v1/manage`
		: productOrigin;
	const docsUrl = "/openapi";
	const allowedOrigins = expandBrowserOrigins(
		config.DASHBOARD_URL,
		config.LANDING_PAGE_URL,
		config.ENVSYNC_DEPLOYMENT_MODE === "hosted" || config.ENVSYNC_EDITION === "enterprise"
			? "https://envsync.cloud"
			: undefined,
		config.ENVSYNC_DEPLOYMENT_MODE === "hosted" || config.ENVSYNC_EDITION === "enterprise"
			? "https://app.envsync.cloud"
			: undefined,
	);

	const openApiDescription = [
		`${apiTitle} documentation.`,
		"",
		isManagement || manageMounted
			? "Enterprise manage routes are mounted at `/api/v1/manage/{module}/...` on this same process (one OpenAPI document, one API process). Tags marked *Only available in Enterprise deployment* require an Enterprise edition."
			: "OSS deployment exposes the core product API only.",
		"",
		"Bearer-token clients can optionally send the `X-EnvSync-Org-Id` header to select an active organization for that request. Cookie sessions continue to use `envsync_active_membership`, and API-key requests ignore this header.",
	].join("\n");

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

	app.use(async (ctx, next) => {
		const tracer = getTracer();
		const method = ctx.req.method;
		const url = new URL(ctx.req.url);
		const path = url.pathname;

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
						"http.url": ctx.req.url,
						"url.path": path,
						"http.target": url.pathname + url.search,
					},
				},
				async span => {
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
						httpRequestDuration.record(duration, {
							"http.method": method,
							"http.route": route,
							"http.status_code": status,
						});

						const otelLogger = logs.getLogger("envsync-api");
						otelLogger.emit({
							severityNumber: status >= 500 ? SeverityNumber.ERROR : status >= 400 ? SeverityNumber.WARN : SeverityNumber.INFO,
							severityText: status >= 500 ? "ERROR" : status >= 400 ? "WARN" : "INFO",
							body: `${method} ${route} ${status} ${duration.toFixed(1)}ms`,
							attributes: {
								"http.method": method,
								"http.route": route,
								"http.status_code": status,
								"http.duration_ms": Math.round(duration),
								"http.url": ctx.req.url,
								"log.type": "http_request",
								"trace.id": span.spanContext().traceId,
								"span.id": span.spanContext().spanId,
								"envsync.user_id": (ctx.get as (k: string) => string | undefined)("user_id") ?? "",
								"envsync.org_id": (ctx.get as (k: string) => string | undefined)("org_id") ?? "",
								"envsync.org_name": (ctx.get as (k: string) => string | undefined)("org_name") ?? "",
								"envsync.role_name": (ctx.get as (k: string) => string | undefined)("role_name") ?? "",
							},
						});

						apiResponseLogger.info({
							method,
							route,
							status,
							duration_ms: Math.round(duration),
							url: ctx.req.url,
							user_id: (ctx.get as (k: string) => string | undefined)("user_id") ?? "",
							org_id: (ctx.get as (k: string) => string | undefined)("org_id") ?? "",
						});

						span.end();
					}
				},
			);
		});
	});

	app.use(
		cors({
			origin: (origin) => {
				if (!origin || allowedOrigins.includes(origin)) {
					return origin || "";
				}
				return "";
			},
			allowHeaders: [
				"Content-Type",
				"Content-Encoding",
				"Authorization",
				"traceparent",
				"tracestate",
				"X-CSRF-Token",
				"X-EnvSync-Org-Id",
				"X-EnvSync-Client",
				"X-EnvSync-Platform-Token",
				"DPoP",
			],
			allowMethods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
			credentials: true,
			maxAge: 3600,
		}),
	);

	app.use("/api/*", async (ctx, next) => {
		await next();
		const allowOrigin = ctx.res.headers.get("Access-Control-Allow-Origin");
		if (allowOrigin) {
			ctx.res.headers.set("Timing-Allow-Origin", allowOrigin);
		}
	});

	app.use("/api/*", analyticsContextMiddleware());
	app.use("/api/*", csrfMiddleware());

	const manageAllow = manageMounted
		? [
				`${MANAGE_API_PREFIX}/license/status`,
				`${MANAGE_API_PREFIX}/license/activate`,
				`${MANAGE_API_PREFIX}/license/verify`,
				`${MANAGE_API_PREFIX}/system/status`,
			]
		: [];
	const coreAllow = isManagement
		? []
		: [
				"/api/system/status",
				"/api/setup/status",
				"/api/setup/org",
				"/api/platform/organizations",
			];
	const publicSamlAllow = manageMounted
		? ["/api/saml/metadata", "/api/saml/acs", "/api/saml/sso"]
		: [];
	app.use("/api/*", enterpriseLicenseLockMiddleware([...coreAllow, ...manageAllow, ...publicSamlAllow]));

	app.use(logger());
	app.use(prettyJSON());
	app.use(poweredBy());

	app.get("/health", async ctx => {
		const decision = await evaluateReadiness();
		return ctx.json(
			{
				...decision.body,
				surface,
				manage_api_prefix: manageMounted ? MANAGE_API_PREFIX : null,
			},
			decision.status as ContentfulStatusCode,
		);
	});

	app.get("/health/mail", async ctx => {
		try {
			const { verifyMailConnection } = await import("@/libs/mail/config");
			await verifyMailConnection();
			return ctx.json({ status: "ok", smtp: { host: "connected" } });
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : String(err);
			return ctx.json({ status: "error", smtp: { error: message } }, 502);
		}
	});

	app.get("/favicon.ico", async ctx => ctx.redirect("https://hono.dev/images/logo-small.png"));

	// First-party ingest proxy: t.<domain>/ph/* → PostHog, t.<domain>/obs/* → OTLP.
	if (!isManagement) {
		app.route("/ph", posthogProxyRouter);
		app.route("/obs", obsProxyRouter);
	}

	// Core product at /api/* (skipped on dedicated management process).
	if (!isManagement) {
		app.route("/", oauthDiscoveryRoutes);
		app.route("/api", await createApiRoutes("core"));
	}
	// Single manage product path (core + optional second process).
	if (manageMounted) {
		app.route(MANAGE_API_PREFIX, await createApiRoutes("management"));
		const { publicSamlRouter, publicAcmeRouter } = await import("envsync-enterprise");
		app.route("/api/saml", publicSamlRouter);
		app.route("/api/acme", publicAcmeRouter);
	}

	restoreWrappedOpenApiHandlers(app);

	const openApiDocumentation = {
		info: {
			title: apiTitle,
			version,
			description: openApiDescription,
		},
		// Tag descriptions appear as section subtitles in Scalar / Swagger UI.
		...(manageMounted || isManagement ? { tags: enterpriseManageOpenApiTags() } : {}),
		components: {
			parameters: {
				XEnvSyncOrgIdHeader: {
					name: "X-EnvSync-Org-Id",
					in: "header",
					required: false,
					description:
						"Optional. Bearer-token clients can use this to select the active organization for the request. Ignored for cookie sessions and API keys.",
					schema: {
						type: "string",
					},
				},
			},
			securitySchemes: {
				bearerAuth: {
					type: "http",
					scheme: "bearer",
					bearerFormat: "JWT",
				},
				apiKeyAuth: {
					type: "apiKey",
					in: "header",
					name: "X-API-Key",
				},
			},
		},
		security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
		servers: [
			{
				url: serverUrl,
				description:
					manageMounted || isManagement
						? "EnvSync API (core + Enterprise manage at /api/v1/manage)"
						: "EnvSync API (core)",
			},
		],
	};

	// generateSpecs + disambiguate so dual-mounted manage routes get unique operationIds for SDKs.
	app.get("/openapi", async c => {
		const raw = (await generateSpecs(app, {
			documentation: openApiDocumentation,
		})) as OpenApiDocument;
		return c.json(requireDocumentedRequestBodies(disambiguateOpenApiOperationIds(raw)));
	});

	app.get(
		"/docs",
		Scalar({
			theme: "elysiajs",
			url: docsUrl,
			title: `${apiTitle} via Scalar`,
		}),
	);

	app.get("/version", ctx => ctx.json({ version, surface }));

	return app;
}
