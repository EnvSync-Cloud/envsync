import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { SpanKind, trace, type Span } from "@opentelemetry/api";
import type { ReadableSpan } from "@opentelemetry/sdk-trace-base";

import { createMcpApp } from "@/app/mcp";
import { DB } from "@/libs/db";
import { resetStartupReadinessForTests } from "@/libs/readiness";
import { apiResponseLogger } from "@/libs/logger";
import {
	TRACE_ATTR,
	applyTraceAttribution,
	currentAttributionAttributes,
	runWithTraceAttributionStore,
	telemetryHttpUrl,
	toSpanAttributes,
	withSpan,
} from "@/libs/telemetry";
import * as atriumOrgLink from "@/services/atrium-org-link.service";
import { AgentClientService } from "@/services/mcp/agent-client.service";
import { ServiceTokenService } from "@/services/service_token.service";
import { config } from "@/utils/env";

import { createTestApiKey } from "../helpers/auth";
import { seedApp, seedEnvType, seedOrg, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import {
	attributionOf,
	ensureTestOtelLogs,
	ensureTestTracer,
	finishedLogRecords,
	finishedSpans,
	hasAttribution,
	resetTestLogs,
	resetTestSpans,
	serverSpanForPath,
} from "../helpers/otel";
import { testRequest } from "../helpers/request";

const MCP_ORIGIN = "https://mcp.envsync.cloud";
const QUERY_ACCESS_TOKEN = "query-cred-secret-9f2c41aa";
const QUERY_API_KEY = "query-api-key-secret-7c1e88";

function captureApiResponseLogs() {
	const entries: unknown[] = [];
	const spy = spyOn(apiResponseLogger, "info").mockImplementation((payload: unknown) => {
		entries.push(payload);
		return apiResponseLogger;
	});
	return {
		entries,
		restore() {
			spy.mockRestore();
		},
	};
}

function assertTelemetryOmitsQueryCredentials(span: ReadableSpan | undefined, logPayloads: unknown[]) {
	const httpUrl = span?.attributes["http.url"];
	const httpTarget = span?.attributes["http.target"];
	expect(typeof httpUrl).toBe("string");
	expect(typeof httpTarget).toBe("string");
	expect(String(httpUrl)).not.toContain("?");
	expect(String(httpUrl)).not.toContain("#");
	expect(String(httpTarget)).not.toContain("?");
	expect(String(httpUrl)).not.toContain(QUERY_ACCESS_TOKEN);
	expect(String(httpUrl)).not.toContain(QUERY_API_KEY);
	expect(String(httpTarget)).not.toContain(QUERY_ACCESS_TOKEN);
	expect(String(httpTarget)).not.toContain(QUERY_API_KEY);

	const logUrls = finishedLogRecords()
		.map(record => record.attributes["http.url"])
		.filter((value): value is string => typeof value === "string");
	expect(logUrls.length).toBeGreaterThan(0);
	for (const url of logUrls) {
		expect(url).not.toContain("?");
		expect(url).not.toContain(QUERY_ACCESS_TOKEN);
		expect(url).not.toContain(QUERY_API_KEY);
	}

	expect(logPayloads.length).toBeGreaterThan(0);
	for (const payload of logPayloads) {
		if (payload && typeof payload === "object" && "url" in payload) {
			expect(String((payload as { url: unknown }).url)).not.toContain("?");
			expect(String((payload as { url: unknown }).url)).not.toContain(QUERY_ACCESS_TOKEN);
			expect(String((payload as { url: unknown }).url)).not.toContain(QUERY_API_KEY);
		}
	}

	const serialized = JSON.stringify({
		span: span?.attributes,
		logs: finishedLogRecords().map(record => record.attributes),
		pino: logPayloads,
	});
	expect(serialized).not.toContain(QUERY_ACCESS_TOKEN);
	expect(serialized).not.toContain(QUERY_API_KEY);
	expect(serialized).not.toContain("access_token=");
	expect(serialized).not.toContain("api_key=");
}

function recordingSpan() {
	const attributes: Record<string, string | number | boolean> = {};
	const span = {
		setAttributes(attrs: Record<string, unknown>) {
			for (const [key, value] of Object.entries(attrs)) {
				if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
					attributes[key] = value;
				}
			}
		},
		attributes,
	};
	return span;
}

describe("telemetryHttpUrl", () => {
	test("drops query, fragment, and userinfo", () => {
		expect(
			telemetryHttpUrl(
				`https://user:pass@mcp.envsync.cloud/rpc?access_token=${QUERY_ACCESS_TOKEN}&api_key=${QUERY_API_KEY}#frag`,
			),
		).toBe("https://mcp.envsync.cloud/rpc");
		expect(telemetryHttpUrl(`/health?access_token=${QUERY_ACCESS_TOKEN}`)).toBe("/health");
		expect(telemetryHttpUrl("http://localhost/api/auth/me?page=1")).toBe("http://localhost/api/auth/me");
	});
});

describe("toSpanAttributes", () => {
	test("sets executor and executee IDs for a user actor", () => {
		expect(
			toSpanAttributes({
				actorType: "user",
				userId: "user-1",
				enduserId: "idp-sub-1",
				orgId: "org-1",
			}),
		).toEqual({
			[TRACE_ATTR.ACTOR_TYPE]: "user",
			[TRACE_ATTR.ENDUSER_ID]: "idp-sub-1",
			[TRACE_ATTR.USER_ID]: "user-1",
			[TRACE_ATTR.ORG_ID]: "org-1",
		});
	});

	test("sets api_key_id for API key actors and omits empty IDs", () => {
		expect(
			toSpanAttributes({
				actorType: "api_key",
				userId: "user-1",
				orgId: "org-1",
				apiKeyId: "key-1",
				enduserId: "  ",
				agentId: null,
			}),
		).toEqual({
			[TRACE_ATTR.ACTOR_TYPE]: "api_key",
			[TRACE_ATTR.ENDUSER_ID]: "user-1",
			[TRACE_ATTR.USER_ID]: "user-1",
			[TRACE_ATTR.API_KEY_ID]: "key-1",
			[TRACE_ATTR.ORG_ID]: "org-1",
		});
	});

	test("sets actor and target org only when they differ", () => {
		expect(
			toSpanAttributes({
				actorType: "user",
				userId: "user-1",
				enduserId: "user-1",
				orgId: "org-b",
				actorOrgId: "org-a",
				targetOrgId: "org-b",
			}),
		).toEqual({
			[TRACE_ATTR.ACTOR_TYPE]: "user",
			[TRACE_ATTR.ENDUSER_ID]: "user-1",
			[TRACE_ATTR.USER_ID]: "user-1",
			[TRACE_ATTR.ORG_ID]: "org-b",
			[TRACE_ATTR.ACTOR_ORG_ID]: "org-a",
			[TRACE_ATTR.TARGET_ORG_ID]: "org-b",
		});

		expect(
			toSpanAttributes({
				actorType: "user",
				userId: "user-1",
				orgId: "org-a",
				actorOrgId: "org-a",
				targetOrgId: "org-a",
			})[TRACE_ATTR.ACTOR_ORG_ID],
		).toBeUndefined();
	});

	test("never copies emails, tokens, or unknown fields", () => {
		const attrs = toSpanAttributes({
			actorType: "agent",
			agentId: "agent-1",
			orgId: "org-1",
			enduserId: "agent-1",
			userId: "user-1",
		});
		const serialized = JSON.stringify(attrs);
		expect(serialized).not.toContain("@");
		expect(serialized).not.toContain("Bearer");
		expect(attrs).not.toHaveProperty("email");
		expect(
			Object.keys(attrs).every(key => key === "enduser.id" || key.startsWith("envsync.")),
		).toBe(true);
	});
});

describe("applyTraceAttribution", () => {
	test("stamps the active span and the request store", () => {
		const span = recordingSpan();
		const original = trace.getActiveSpan.bind(trace);
		trace.getActiveSpan = () => span as unknown as Span;
		try {
			runWithTraceAttributionStore(() => {
				applyTraceAttribution({
					actorType: "service",
					userId: "user-9",
					enduserId: "user-9",
					orgId: "org-9",
				});
				expect(span.attributes[TRACE_ATTR.ACTOR_TYPE]).toBe("service");
				expect(span.attributes[TRACE_ATTR.USER_ID]).toBe("user-9");
				expect(span.attributes[TRACE_ATTR.ORG_ID]).toBe("org-9");
				expect(span.attributes[TRACE_ATTR.ENDUSER_ID]).toBe("user-9");
				expect(currentAttributionAttributes()[TRACE_ATTR.ORG_ID]).toBe("org-9");
			});
		} finally {
			trace.getActiveSpan = original;
		}
	});

	test("does not throw when no span is active", () => {
		expect(() =>
			applyTraceAttribution({
				actorType: "user",
				userId: "user-1",
				orgId: "org-1",
			}),
		).not.toThrow();
	});

	test("later enrichment updates the store and active span", () => {
		const span = recordingSpan();
		const original = trace.getActiveSpan.bind(trace);
		trace.getActiveSpan = () => span as unknown as Span;
		try {
			runWithTraceAttributionStore(() => {
				applyTraceAttribution({
					actorType: "user",
					userId: "user-1",
					enduserId: "idp-1",
					orgId: "org-a",
					actorOrgId: "org-a",
					targetOrgId: "org-a",
				});
				applyTraceAttribution({
					actorType: "user",
					userId: "user-2",
					enduserId: "idp-1",
					orgId: "org-b",
					actorOrgId: "org-a",
					targetOrgId: "org-b",
				});
				expect(currentAttributionAttributes()).toMatchObject({
					[TRACE_ATTR.USER_ID]: "user-2",
					[TRACE_ATTR.ORG_ID]: "org-b",
					[TRACE_ATTR.ACTOR_ORG_ID]: "org-a",
					[TRACE_ATTR.TARGET_ORG_ID]: "org-b",
				});
				expect(span.attributes[TRACE_ATTR.TARGET_ORG_ID]).toBe("org-b");
			});
		} finally {
			trace.getActiveSpan = original;
		}
	});
});

describe.serial("authenticated request span attribution", () => {
	let seed: SeedOrgResult;

	beforeAll(async () => {
		ensureTestTracer();
		ensureTestOtelLogs();
		seed = await seedOrg();
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
			have_api_access: true,
			have_billing_options: true,
			have_webhook_access: true,
		});
	});

	beforeEach(() => {
		resetTestSpans();
		resetTestLogs();
	});

	afterEach(() => {
		resetTestSpans();
		resetTestLogs();
	});

	afterAll(() => {
		resetTestSpans();
		resetTestLogs();
	});

	test("JWT session sets enduser.id, user_id, actor_type, and org_id", async () => {
		const res = await testRequest("/api/auth/me", { token: seed.masterUser.token });
		expect(res.status).toBe(200);

		const attrs = attributionOf(serverSpanForPath("/api/auth/me"));
		expect(attrs[TRACE_ATTR.ENDUSER_ID]).toBe(seed.masterUser.authServiceId);
		expect(attrs[TRACE_ATTR.USER_ID]).toBe(seed.masterUser.id);
		expect(attrs[TRACE_ATTR.ACTOR_TYPE]).toBe("user");
		expect(attrs[TRACE_ATTR.ORG_ID]).toBe(seed.org.id);
		expect(attrs[TRACE_ATTR.API_KEY_ID]).toBeUndefined();
		expect(attrs[TRACE_ATTR.AGENT_ID]).toBeUndefined();
	});

	test("API key sets actor_type api_key and api_key_id", async () => {
		const apiKey = await createTestApiKey(seed.masterUser.id, seed.org.id);
		const res = await testRequest("/api/auth/me", { apiKey: apiKey.key });
		expect(res.status).toBe(200);

		const attrs = attributionOf(serverSpanForPath("/api/auth/me"));
		expect(attrs[TRACE_ATTR.ENDUSER_ID]).toBe(seed.masterUser.id);
		expect(attrs[TRACE_ATTR.USER_ID]).toBe(seed.masterUser.id);
		expect(attrs[TRACE_ATTR.ACTOR_TYPE]).toBe("api_key");
		expect(attrs[TRACE_ATTR.ORG_ID]).toBe(seed.org.id);
		expect(attrs[TRACE_ATTR.API_KEY_ID]).toBe(apiKey.id);
	});

	test("service token sets actor_type service", async () => {
		const app = await seedApp(seed.org.id);
		const envType = await seedEnvType(seed.org.id, app.id);
		const created = await ServiceTokenService.createToken({
			org_id: seed.org.id,
			created_by_user_id: seed.masterUser.id,
			name: "otel-service-token",
			scopes: [{ env_type_id: envType.id, path: "/" }],
			expires_in_days: 1,
		});

		const res = await testRequest("/api/env", {
			method: "POST",
			token: created.token,
			body: { app_id: app.id, env_type_id: envType.id },
		});
		expect([200, 403]).toContain(res.status);

		const attrs = attributionOf(serverSpanForPath("/api/env"));
		expect(attrs[TRACE_ATTR.ACTOR_TYPE]).toBe("service");
		expect(attrs[TRACE_ATTR.USER_ID]).toBe(seed.masterUser.id);
		expect(attrs[TRACE_ATTR.ENDUSER_ID]).toBe(seed.masterUser.id);
		expect(attrs[TRACE_ATTR.ORG_ID]).toBe(seed.org.id);
	});

	test("cross-org bearer selection sets actor_org_id and target_org_id", async () => {
		const secondary = await seedOrg({
			orgName: "OTel Target Org",
			orgSlug: `otel-target-${randomUUID().slice(0, 8)}`,
		});
		const db = await DB.getInstance();
		const membershipId = randomUUID();
		await db
			.insertInto("users")
			.values({
				id: membershipId,
				email: `shared-${membershipId}@test.local`,
				org_id: secondary.org.id,
				role_id: secondary.roles.master.id,
				auth_service_id: seed.masterUser.authServiceId,
				full_name: "Shared Membership",
				is_active: true,
				created_at: new Date(),
				updated_at: new Date(),
				last_login: null,
			})
			.execute();
		setupUserOrgTuples(membershipId, secondary.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
			have_api_access: true,
			have_billing_options: true,
			have_webhook_access: true,
		});

		const res = await testRequest("/api/auth/me", {
			token: seed.masterUser.token,
			headers: { "X-EnvSync-Org-Id": secondary.org.id },
		});
		expect(res.status).toBe(200);

		const attrs = attributionOf(serverSpanForPath("/api/auth/me"));
		expect(attrs[TRACE_ATTR.USER_ID]).toBe(membershipId);
		expect(attrs[TRACE_ATTR.ORG_ID]).toBe(secondary.org.id);
		expect(attrs[TRACE_ATTR.ACTOR_ORG_ID]).toBe(seed.org.id);
		expect(attrs[TRACE_ATTR.TARGET_ORG_ID]).toBe(secondary.org.id);
		expect(attrs[TRACE_ATTR.ACTOR_TYPE]).toBe("user");
		expect(attrs[TRACE_ATTR.ENDUSER_ID]).toBe(seed.masterUser.authServiceId);
	});

	test("rejected query credentials and successful query strings are omitted from telemetry URLs", async () => {
		const logs = captureApiResponseLogs();
		try {
			const res = await testRequest("/api/auth/me", {
				token: seed.masterUser.token,
				query: {
					access_token: QUERY_ACCESS_TOKEN,
					api_key: QUERY_API_KEY,
					page: "1",
				},
			});
			expect(res.status).toBe(400);
			expect((await res.json<{ code?: string }>()).code).toBe("AUTH_QUERY_UNSUPPORTED");
			assertTelemetryOmitsQueryCredentials(serverSpanForPath("/api/auth/me"), logs.entries);

			resetTestSpans();
			resetTestLogs();
			logs.entries.length = 0;

			const ok = await testRequest("/api/auth/me", {
				token: seed.masterUser.token,
				query: { page: "1", ref: "next" },
			});
			expect(ok.status).toBe(200);
			assertTelemetryOmitsQueryCredentials(serverSpanForPath("/api/auth/me"), logs.entries);
			expect(serverSpanForPath("/api/auth/me")?.attributes["http.url"]).toBe(
				"http://localhost/api/auth/me",
			);
			expect(serverSpanForPath("/api/auth/me")?.attributes["http.target"]).toBe("/api/auth/me");
		} finally {
			logs.restore();
		}
	});

	test("MCP agent ping sets actor_type agent, agent_id, and org_id", async () => {
		const enabled = await testRequest("/api/mcp/agent-dcr", {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { enabled: true },
		});
		expect(enabled.status).toBe(200);

		const registrar = Buffer.from(
			`${config.ATRIUM_AGENT_DCR_CLIENT_ID}:${config.ATRIUM_AGENT_DCR_CLIENT_SECRET}`,
		).toString("base64");
		const registered = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: { Authorization: `Basic ${registrar}` },
			body: { client_name: "OTel agent", org_id: seed.org.id },
		});
		expect(registered.status).toBe(201);
		const created = (await registered.json()) as {
			id: string;
			client_id: string;
			client_secret: string;
		};
		const issued = await testRequest("/api/mcp/oauth/token", {
			method: "POST",
			body: {
				grant_type: "client_credentials",
				client_id: created.client_id,
				client_secret: created.client_secret,
			},
		});
		expect(issued.status).toBe(200);
		const token = ((await issued.json()) as { access_token: string }).access_token;
		const approved = await testRequest(`/api/mcp/agent-access/${created.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(approved.status).toBe(200);

		resetTestSpans();
		const app = await createMcpApp();
		const response = await app.request(`${MCP_ORIGIN}/`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${token}`,
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
		});
		expect(response.status).toBe(200);

		const attrs = attributionOf(serverSpanForPath("/"));
		expect(attrs[TRACE_ATTR.ACTOR_TYPE]).toBe("agent");
		expect(attrs[TRACE_ATTR.AGENT_ID]).toBe(created.id);
		expect(attrs[TRACE_ATTR.ORG_ID]).toBe(seed.org.id);
		expect(attrs[TRACE_ATTR.ENDUSER_ID]).toBe(created.id);
		expect(JSON.stringify(attrs)).not.toContain(token);
	});

	test("MCP telemetry drops query credentials on an authenticated ping", async () => {
		const enabled = await testRequest("/api/mcp/agent-dcr", {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { enabled: true },
		});
		expect(enabled.status).toBe(200);

		const registrar = Buffer.from(
			`${config.ATRIUM_AGENT_DCR_CLIENT_ID}:${config.ATRIUM_AGENT_DCR_CLIENT_SECRET}`,
		).toString("base64");
		const registered = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: { Authorization: `Basic ${registrar}` },
			body: { client_name: "OTel query agent", org_id: seed.org.id },
		});
		expect(registered.status).toBe(201);
		const created = (await registered.json()) as {
			id: string;
			client_id: string;
			client_secret: string;
		};
		const issued = await testRequest("/api/mcp/oauth/token", {
			method: "POST",
			body: {
				grant_type: "client_credentials",
				client_id: created.client_id,
				client_secret: created.client_secret,
			},
		});
		expect(issued.status).toBe(200);
		const token = ((await issued.json()) as { access_token: string }).access_token;
		const approved = await testRequest(`/api/mcp/agent-access/${created.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(approved.status).toBe(200);

		resetTestSpans();
		resetTestLogs();
		const logs = captureApiResponseLogs();
		try {
			const app = await createMcpApp();
			const response = await app.request(
				`${MCP_ORIGIN}/?access_token=${QUERY_ACCESS_TOKEN}&api_key=${QUERY_API_KEY}`,
				{
					method: "POST",
					headers: {
						"content-type": "application/json",
						authorization: `Bearer ${token}`,
					},
					body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
				},
			);
			expect(response.status).toBe(200);
			assertTelemetryOmitsQueryCredentials(serverSpanForPath("/"), logs.entries);
			expect(serverSpanForPath("/")?.attributes["http.url"]).toBe(`${MCP_ORIGIN}/`);
			expect(serverSpanForPath("/")?.attributes["http.target"]).toBe("/");
			expect(JSON.stringify(attributionOf(serverSpanForPath("/")))).not.toContain(token);
		} finally {
			logs.restore();
		}
	});

	test("attribution lookup failure does not break an authenticated MCP ping or notification", async () => {
		const enabled = await testRequest("/api/mcp/agent-dcr", {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { enabled: true },
		});
		expect(enabled.status).toBe(200);

		const registrar = Buffer.from(
			`${config.ATRIUM_AGENT_DCR_CLIENT_ID}:${config.ATRIUM_AGENT_DCR_CLIENT_SECRET}`,
		).toString("base64");
		const registered = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: { Authorization: `Basic ${registrar}` },
			body: { client_name: "OTel lookup agent", org_id: seed.org.id },
		});
		expect(registered.status).toBe(201);
		const created = (await registered.json()) as {
			id: string;
			client_id: string;
			client_secret: string;
		};
		const issued = await testRequest("/api/mcp/oauth/token", {
			method: "POST",
			body: {
				grant_type: "client_credentials",
				client_id: created.client_id,
				client_secret: created.client_secret,
			},
		});
		expect(issued.status).toBe(200);
		const token = ((await issued.json()) as { access_token: string }).access_token;
		const approved = await testRequest(`/api/mcp/agent-access/${created.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(approved.status).toBe(200);

		const findOriginal = AgentClientService.findByAccessToken.bind(AgentClientService);
		const findSpy = spyOn(AgentClientService, "findByAccessToken").mockImplementation(async presented => {
			const agent = await findOriginal(presented);
			if (!agent) return agent;
			return {
				...agent,
				atrium: {
					sub: "otel-attribution-sub",
					oauthClientId: null,
					oauthClientName: null,
				},
			};
		});
		const lookupSpy = spyOn(atriumOrgLink, "activeAtriumMemberUserId").mockRejectedValue(
			new Error("attribution lookup failed"),
		);
		try {
			const app = await createMcpApp();
			resetTestSpans();
			const ping = await app.request(`${MCP_ORIGIN}/`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					authorization: `Bearer ${token}`,
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
			});
			expect(ping.status).toBe(200);
			expect(lookupSpy).toHaveBeenCalled();
			const pingAttrs = attributionOf(serverSpanForPath("/"));
			expect(pingAttrs[TRACE_ATTR.ACTOR_TYPE]).toBe("agent");
			expect(pingAttrs[TRACE_ATTR.AGENT_ID]).toBe(created.id);
			expect(pingAttrs[TRACE_ATTR.ORG_ID]).toBe(seed.org.id);
			expect(pingAttrs[TRACE_ATTR.USER_ID]).toBeUndefined();

			const noted = await app.request(`${MCP_ORIGIN}/`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					authorization: `Bearer ${token}`,
				},
				body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
			});
			expect(noted.status).toBe(202);

			const unauthenticated = await app.request(`${MCP_ORIGIN}/`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }),
			});
			expect(unauthenticated.status).toBe(401);
			expect(((await unauthenticated.json()) as { code?: string }).code).toBe("AGENT_AUTH_REJECTED");
		} finally {
			lookupSpy.mockRestore();
			findSpy.mockRestore();
		}
	});

	test("child spans created after auth inherit attribution", async () => {
		ensureTestTracer();
		resetTestSpans();
		await runWithTraceAttributionStore(async () => {
			applyTraceAttribution({
				actorType: "user",
				userId: "child-user",
				enduserId: "child-user",
				orgId: "child-org",
			});
			await withSpan("otel.child", { "db.system": "test" }, async () => "ok");
		});
		const child = finishedSpans().find(span => span.name === "otel.child");
		expect(child).toBeDefined();
		expect(child?.kind).toBe(SpanKind.INTERNAL);
		expect(child?.attributes[TRACE_ATTR.USER_ID]).toBe("child-user");
		expect(child?.attributes[TRACE_ATTR.ORG_ID]).toBe("child-org");
		expect(child?.attributes[TRACE_ATTR.ACTOR_TYPE]).toBe("user");
		expect(child?.attributes["db.system"]).toBe("test");
	});
});

describe.serial("unauthenticated routes do not leak attribution", () => {
	beforeAll(() => {
		ensureTestTracer();
		ensureTestOtelLogs();
	});

	beforeEach(() => {
		resetTestSpans();
		resetTestLogs();
	});

	test("/health does not crash and does not set user or org attributes", async () => {
		resetStartupReadinessForTests();
		const res = await testRequest("/health");
		expect(res.status).toBe(200);

		const span = serverSpanForPath("/health");
		expect(span).toBeDefined();
		expect(hasAttribution(span)).toBe(false);
		expect(span?.attributes[TRACE_ATTR.ENDUSER_ID]).toBeUndefined();
		expect(span?.attributes[TRACE_ATTR.USER_ID]).toBeUndefined();
		expect(span?.attributes[TRACE_ATTR.ACTOR_TYPE]).toBeUndefined();
		expect(span?.attributes[TRACE_ATTR.ORG_ID]).toBeUndefined();
		expect(span?.attributes["http.status_code"]).toBe(res.status);
	});

	test("missing credentials do not stamp bogus actor attributes", async () => {
		const res = await testRequest("/api/auth/me");
		expect(res.status).toBe(401);

		const span = serverSpanForPath("/api/auth/me");
		expect(span).toBeDefined();
		expect(hasAttribution(span)).toBe(false);
		expect(span?.attributes[TRACE_ATTR.USER_ID]).toBeUndefined();
		expect(span?.attributes[TRACE_ATTR.ORG_ID]).toBeUndefined();
	});

	test("MCP /health does not set actor attributes", async () => {
		resetStartupReadinessForTests();
		const app = await createMcpApp();
		const response = await app.request(`${MCP_ORIGIN}/health`);
		expect(response.status).toBe(200);

		const span = serverSpanForPath("/health");
		expect(span).toBeDefined();
		expect(hasAttribution(span)).toBe(false);
	});

	test("query credentials on unauthenticated requests never appear in telemetry", async () => {
		const logs = captureApiResponseLogs();
		try {
			const rejected = await testRequest("/api/auth/me", {
				query: { access_token: QUERY_ACCESS_TOKEN, api_key: QUERY_API_KEY },
			});
			expect(rejected.status).toBe(400);
			expect((await rejected.json<{ code?: string }>()).code).toBe("AUTH_QUERY_UNSUPPORTED");
			assertTelemetryOmitsQueryCredentials(serverSpanForPath("/api/auth/me"), logs.entries);

			resetTestSpans();
			resetTestLogs();
			logs.entries.length = 0;

			resetStartupReadinessForTests();
			const health = await testRequest("/health", {
				query: { access_token: QUERY_ACCESS_TOKEN, api_key: QUERY_API_KEY },
			});
			expect(health.status).toBe(200);
			assertTelemetryOmitsQueryCredentials(serverSpanForPath("/health"), logs.entries);
			expect(hasAttribution(serverSpanForPath("/health"))).toBe(false);

			resetTestSpans();
			resetTestLogs();
			logs.entries.length = 0;

			const app = await createMcpApp();
			const mcpRejected = await app.request(
				`${MCP_ORIGIN}/?access_token=${QUERY_ACCESS_TOKEN}&api_key=${QUERY_API_KEY}`,
				{
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
				},
			);
			expect(mcpRejected.status).toBe(401);
			assertTelemetryOmitsQueryCredentials(serverSpanForPath("/"), logs.entries);
		} finally {
			logs.restore();
		}
	});
});
