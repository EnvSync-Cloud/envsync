/**
 * E2E: OpenTelemetry actor and tenant attribution on real services.
 *
 * Authenticated requests stamp user/org IDs on the server span. Unauthenticated
 * `/health` stays unattributed.
 */
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";

import { resetStartupReadinessForTests } from "@/libs/readiness";
import { TRACE_ATTR } from "@/libs/telemetry";

import {
	attributionOf,
	ensureTestTracer,
	hasAttribution,
	resetTestSpans,
	serverSpanForPath,
} from "../../helpers/otel";
import { testRequest } from "../../helpers/request";
import { checkServiceHealth, seedE2EOrg, type E2ESeed } from "../helpers/real-auth";

let seed: E2ESeed;

beforeAll(async () => {
	await checkServiceHealth();
	seed = await seedE2EOrg();
	ensureTestTracer();
});

beforeEach(() => {
	resetTestSpans();
});

describe("OTel trace attribution E2E", () => {
	test("unauthenticated /health has no actor or tenant attributes", async () => {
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

	test("authenticated session stamps actor and tenant attributes", async () => {
		const res = await testRequest("/api/auth/me", { token: seed.masterUser.token });
		expect(res.status).toBe(200);

		const attrs = attributionOf(serverSpanForPath("/api/auth/me"));
		expect(attrs[TRACE_ATTR.ACTOR_TYPE]).toBe("user");
		expect(attrs[TRACE_ATTR.USER_ID]).toBe(seed.masterUser.id);
		expect(attrs[TRACE_ATTR.ORG_ID]).toBe(seed.org.id);
		expect(attrs[TRACE_ATTR.ENDUSER_ID]).toBe(seed.masterUser.authServiceId);
		expect(attrs[TRACE_ATTR.API_KEY_ID]).toBeUndefined();
		expect(attrs[TRACE_ATTR.AGENT_ID]).toBeUndefined();
		expect(JSON.stringify(attrs)).not.toContain(seed.masterUser.token);
		expect(JSON.stringify(attrs)).not.toContain(seed.masterUser.email);
	});

	test("API key stamps api_key actor and tenant attributes", async () => {
		const created = await testRequest("/api/api_key", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "E2E OTel Key", description: "OTel attribution" },
		});
		expect(created.status).toBe(201);
		const apiKey = await created.json<{ id: string; key: string }>();

		resetTestSpans();
		const res = await testRequest("/api/auth/me", { apiKey: apiKey.key });
		expect(res.status).toBe(200);

		const attrs = attributionOf(serverSpanForPath("/api/auth/me"));
		expect(attrs[TRACE_ATTR.ACTOR_TYPE]).toBe("api_key");
		expect(attrs[TRACE_ATTR.USER_ID]).toBe(seed.masterUser.id);
		expect(attrs[TRACE_ATTR.ORG_ID]).toBe(seed.org.id);
		expect(attrs[TRACE_ATTR.API_KEY_ID]).toBe(apiKey.id);
		expect(JSON.stringify(attrs)).not.toContain(apiKey.key);
	});
});
