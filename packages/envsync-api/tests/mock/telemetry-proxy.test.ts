import { afterEach, describe, expect, test } from "bun:test";

import {
	forwardTelemetryRequest,
	normalizeProxyPath,
	posthogAssetsOrigin,
	posthogIngestOrigin,
	resolveObsUpstream,
	resolvePosthogUpstream,
	TELEMETRY_UPSTREAM_TIMEOUT_MS,
} from "@/libs/telemetry-proxy";
import { testRequest } from "../helpers/request";

describe("telemetry proxy path rules", () => {
	test("strips /ph and /obs prefixes and rejects traversal", () => {
		expect(normalizeProxyPath("/ph/e/", "/ph")).toBe("/e/");
		expect(normalizeProxyPath("/obs/v1/traces", "/obs")).toBe("/v1/traces");
		expect(normalizeProxyPath("/ph/../secret", "/ph")).toBeNull();
		expect(normalizeProxyPath("/ph/https://evil.test", "/ph")).toBeNull();
	});

	test("routes PostHog static assets to the assets origin", () => {
		expect(resolvePosthogUpstream("/e/")).toEqual({
			origin: posthogIngestOrigin(),
			urlPath: "/e/",
		});
		expect(resolvePosthogUpstream("/static/array.js")).toEqual({
			origin: posthogAssetsOrigin(),
			urlPath: "/static/array.js",
		});
		expect(resolvePosthogUpstream("/cfg/")).toEqual({
			origin: posthogIngestOrigin(),
			urlPath: "/flags/",
		});
		expect(resolvePosthogUpstream("/a/array.js")).toEqual({
			origin: posthogAssetsOrigin(),
			urlPath: "/static/array.js",
		});
		expect(resolvePosthogUpstream("/")).toBeNull();
	});

	test("allows only OTLP HTTP paths for /obs", () => {
		expect(resolveObsUpstream("/v1/traces")?.urlPath).toBe("/v1/traces");
		expect(resolveObsUpstream("/v1/logs")?.urlPath).toBe("/v1/logs");
		expect(resolveObsUpstream("/api/dashboards")).toBeNull();
	});
});

describe("telemetry proxy HTTP", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	test("GET /ph and /obs are ready without calling upstream", async () => {
		const ph = await testRequest("/ph");
		const obs = await testRequest("/obs");
		expect(ph.status).toBe(200);
		expect(await ph.json()).toMatchObject({ ok: true, proxy: "posthog" });
		expect(obs.status).toBe(200);
		expect(await obs.json()).toMatchObject({ ok: true, proxy: "otel" });
	});

	test("forwards /ph/e/ to PostHog ingest and strips cookies", async () => {
		const seen: { url: string; cookie: string | null }[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const req = new Request(input, init);
			seen.push({ url: req.url, cookie: req.headers.get("cookie") });
			return new Response(JSON.stringify({ status: 1 }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;

		const res = await testRequest("/ph/e/", {
			method: "POST",
			headers: { "content-type": "application/json", cookie: "access_token=secret" },
			body: { event: "app_created" },
		});
		expect(res.status).toBe(200);
		expect(seen[0]?.url.startsWith(`${posthogIngestOrigin()}/e/`)).toBe(true);
		expect(seen[0]?.cookie).toBeNull();
	});

	test("rejects unknown /obs paths", async () => {
		const res = await testRequest("/obs/admin");
		expect(res.status).toBe(404);
		expect(res.headers.get("Access-Control-Allow-Origin")).toBeTruthy();
	});

	test("answers OTLP preflight without forwarding and sets CORS", async () => {
		let forwarded = 0;
		globalThis.fetch = (async () => {
			forwarded += 1;
			return new Response(null, { status: 204 });
		}) as typeof fetch;

		const res = await testRequest("/obs/v1/traces", {
			method: "OPTIONS",
			headers: { origin: "https://envsync.cloud", "access-control-request-method": "POST" },
		});
		expect(res.status).toBe(204);
		expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://envsync.cloud");
		expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
		expect(forwarded).toBe(0);
	});

	test("returns 502 when the collector is unreachable", async () => {
		globalThis.fetch = (async () => {
			throw new TypeError("connect ECONNREFUSED");
		}) as unknown as typeof fetch;

		const res = await testRequest("/obs/v1/traces", {
			method: "POST",
			headers: { origin: "https://envsync.cloud", "content-type": "application/json" },
			body: { resourceSpans: [] },
		});
		expect(res.status).toBe(502);
		expect(await res.json()).toEqual({ error: "telemetry upstream unavailable" });
		expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://envsync.cloud");
	});

	test("returns 502 when the collector times out", async () => {
		globalThis.fetch = (async () => {
			throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
		}) as unknown as typeof fetch;

		const res = await testRequest("/obs/v1/logs", {
			method: "POST",
			headers: { origin: "https://envsync.cloud", "content-type": "application/json" },
			body: { resourceLogs: [] },
		});
		expect(res.status).toBe(502);
		expect(await res.json()).toEqual({ error: "telemetry upstream timeout" });
	});

	test("bounds the upstream fetch with AbortSignal.timeout", async () => {
		const original = AbortSignal.timeout;
		let timeoutMs = 0;
		let sawSignal = false;
		AbortSignal.timeout = ((ms: number) => {
			timeoutMs = ms;
			return new AbortController().signal;
		}) as typeof AbortSignal.timeout;
		try {
			globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
				sawSignal = init?.signal instanceof AbortSignal;
				return new Response(null, { status: 204 });
			}) as unknown as typeof fetch;
			const res = await forwardTelemetryRequest({
				method: "POST",
				target: { origin: "http://otel-agent:4318", urlPath: "/v1/traces" },
				search: "",
				headers: new Headers({ "content-type": "application/json" }),
				body: new TextEncoder().encode("{}").buffer,
			});
			expect(res.status).toBe(204);
			expect(timeoutMs).toBe(TELEMETRY_UPSTREAM_TIMEOUT_MS);
			expect(TELEMETRY_UPSTREAM_TIMEOUT_MS).toBe(5000);
			expect(sawSignal).toBe(true);
		} finally {
			AbortSignal.timeout = original;
		}
	});

	test("forwards OTLP POST and keeps CORS on the 204", async () => {
		globalThis.fetch = (async () => new Response(null, { status: 204 })) as typeof fetch;

		const res = await testRequest("/obs/v1/traces", {
			method: "POST",
			headers: { origin: "https://envsync.cloud", "content-type": "application/json" },
			body: { resourceSpans: [] },
		});
		expect(res.status).toBe(204);
		expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://envsync.cloud");
	});
});
