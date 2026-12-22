import { describe, expect, test } from "bun:test";

import { StaticServerKeyProvider } from "@/services/feature-flags.client";
import { FlagsmithAdminProvisionClient } from "@/services/flagsmith-admin-provision.client";
import {
	featureKeysToProvision,
	parseFlagsmithSegmentArgs,
	runFlagsmithSegmentSync,
} from "@/services/flagsmith-segment-sync";
import {
	FLAGSMITH_PLAN_SEGMENTS,
	planSegmentRules,
	templateDocumentForPlan,
} from "@/services/flagsmith-plan-segments";
import type { PlanId } from "@/services/plan.catalog";

function expectedStateCount(): number {
	return FLAGSMITH_PLAN_SEGMENTS.reduce(
		(total, segment) => total + Object.keys(templateDocumentForPlan(segment.plan).flags).length,
		0,
	);
}

function parseFlagsmith(input: RequestInfo | URL, init?: RequestInit) {
	const url = String(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
	const method = (init?.method ?? "GET").toUpperCase();
	let path = url;
	try {
		path = new URL(url).pathname;
	} catch {
		const query = url.indexOf("?");
		path = query >= 0 ? url.slice(0, query) : url;
	}
	return { url, method, path };
}

function isProjectFeatures(path: string): boolean {
	return /\/api\/v1\/projects\/\d+\/features\/$/.test(path);
}

function isProjectSegmentsCollection(path: string): boolean {
	return /\/api\/v1\/projects\/\d+\/segments\/$/.test(path);
}

function isProjectSegmentItem(path: string): boolean {
	return /\/api\/v1\/projects\/\d+\/segments\/\d+\/$/.test(path);
}

function withServerIds(plan: PlanId, startId = 1): unknown {
	const tag = (value: unknown, id: { n: number }): unknown => {
		if (Array.isArray(value)) return value.map(item => tag(item, id));
		if (!value || typeof value !== "object") return value;
		const nextId = id.n++;
		const copy: Record<string, unknown> = { id: nextId };
		for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
			copy[key] = tag(nested, id);
		}
		return copy;
	};
	return tag(planSegmentRules(plan), { n: startId });
}

describe("parseFlagsmithSegmentArgs", () => {
	test("defaults to dry-run", () => {
		const parsed = parseFlagsmithSegmentArgs([]);
		expect(parsed.ok).toBe(true);
		if (parsed.ok) expect(parsed.options.dryRun).toBe(true);
	});

	test("apply turns dry-run off", () => {
		const parsed = parseFlagsmithSegmentArgs(["--apply", "--delay-ms", "0"]);
		expect(parsed.ok).toBe(true);
		if (parsed.ok) {
			expect(parsed.options.dryRun).toBe(false);
			expect(parsed.options.delayMs).toBe(0);
		}
	});
});

describe("runFlagsmithSegmentSync", () => {
	test("provisions Developer, Pro, and Enterprise segments", async () => {
		const created: string[] = [];
		const features = new Map<string, number>();
		const segments = new Map<string, number>();
		let nextId = 1;
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if (path.includes("/feature-segments/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (path.includes("/feature-segments/") && method === "POST") {
				created.push("feature-segment");
				return Response.json({ id: nextId++ });
			}
			if (path.includes("/featurestates/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (path.includes("/featurestates/") && method === "POST") {
				created.push("state");
				return Response.json({ id: nextId++ });
			}
			if (isProjectFeatures(path) && method === "GET") {
				return Response.json({
					results: [...features.entries()].map(([name, id]) => ({ id, name, type: "STANDARD" })),
				});
			}
			if (isProjectFeatures(path) && method === "POST") {
				const body = JSON.parse(String(init?.body ?? "{}")) as { name?: string };
				const id = nextId++;
				features.set(body.name ?? "", id);
				created.push(`feature:${body.name}`);
				return Response.json({ id, name: body.name });
			}
			if ((path === "/api/v1/projects/" || path === "/api/v1/projects") && method === "GET") {
				return Response.json({ results: [{ id: 1, name: "EnvSync" }] });
			}
			if (path === "/api/v1/environments/env-key/" && method === "GET") {
				return Response.json({ id: 10, name: "Production", api_key: "env-key", project: 1 });
			}
			if (path.startsWith("/api/v1/environments/") && method === "GET") {
				return Response.json({ results: [{ id: 10, name: "Production", api_key: "env-key", project: 1 }] });
			}
			if (isProjectSegmentsCollection(path) && method === "GET") {
				return Response.json({
					results: [...segments.entries()].map(([name, id]) => ({ id, name, rules: [] })),
				});
			}
			if (isProjectSegmentsCollection(path) && method === "POST") {
				const body = JSON.parse(String(init?.body ?? "{}")) as { name?: string };
				const id = nextId++;
				segments.set(body.name ?? "", id);
				created.push(`segment:${body.name}`);
				return Response.json({ id, name: body.name });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;

		try {
			const client = new FlagsmithAdminProvisionClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
				keyProvider: new StaticServerKeyProvider("env-key"),
			});
			const result = await runFlagsmithSegmentSync(
				{ dryRun: false, delayMs: 0 },
				{ client, sleep: async () => undefined },
			);
			expect(result.exitCode).toBe(0);
			expect(result.summary.segments_created).toBe(3);
			expect(created.filter(item => item.startsWith("segment:"))).toEqual([
				"segment:Developer Plan",
				"segment:Pro Plan",
				"segment:Enterprise Plan",
			]);
			expect(result.summary.features_created).toBe(featureKeysToProvision().length);
			expect(created.filter(item => item === "state")).toHaveLength(expectedStateCount());
			expect(created.filter(item => item === "feature-segment").length).toBeGreaterThan(0);
			expect(FLAGSMITH_PLAN_SEGMENTS).toHaveLength(3);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("does not patch a segment whose rules only differ by server ids", async () => {
		const patches: string[] = [];
		let nextSegmentFeatureId = 90;
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if (path.includes("/feature-segments/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (path.includes("/feature-segments/") && method === "POST") {
				return Response.json({ id: nextSegmentFeatureId++ });
			}
			if (path.includes("/featurestates/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (path.includes("/featurestates/") && method === "POST") {
				return Response.json({ id: nextSegmentFeatureId++ });
			}
			if (isProjectFeatures(path) && method === "GET") {
				return Response.json({
					results: featureKeysToProvision().map((name, index) => ({ id: index + 1, name, type: "STANDARD" })),
				});
			}
			if ((path === "/api/v1/projects/" || path === "/api/v1/projects") && method === "GET") {
				return Response.json({ results: [{ id: 1, name: "EnvSync" }] });
			}
			if (path === "/api/v1/environments/env-key/" && method === "GET") {
				return Response.json({ id: 10, name: "Production", api_key: "env-key", project: 1 });
			}
			if (path.startsWith("/api/v1/environments/") && method === "GET") {
				return Response.json({ results: [{ id: 10, name: "Production", api_key: "env-key", project: 1 }] });
			}
			if (isProjectSegmentsCollection(path) && method === "GET") {
				return Response.json({
					results: FLAGSMITH_PLAN_SEGMENTS.map((segment, index) => ({
						id: index + 11,
						name: segment.name,
						description: segment.description,
						rules: withServerIds(segment.plan, (index + 1) * 100),
					})),
				});
			}
			if (isProjectSegmentItem(path) && method === "PATCH") {
				patches.push(path);
				return Response.json({ id: 11 });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;

		try {
			const client = new FlagsmithAdminProvisionClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
				keyProvider: new StaticServerKeyProvider("env-key"),
			});
			const result = await runFlagsmithSegmentSync(
				{ dryRun: false, delayMs: 0 },
				{ client, sleep: async () => undefined },
			);
			expect(result.exitCode).toBe(0);
			expect(result.summary.segments_unchanged).toBe(3);
			expect(result.summary.segments_updated).toBe(0);
			expect(patches).toEqual([]);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("dry-run lists the three plan segments without writing", async () => {
		const writes: string[] = [];
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if (method !== "GET") {
				writes.push(`${method} ${path}`);
				return Response.json({ detail: path }, { status: 405 });
			}
			if ((path === "/api/v1/projects/" || path === "/api/v1/projects")) {
				return Response.json({ results: [{ id: 1, name: "EnvSync" }] });
			}
			if (path === "/api/v1/environments/env-key/") {
				return Response.json({ id: 10, name: "Production", api_key: "env-key", project: 1 });
			}
			if (path.startsWith("/api/v1/environments/")) {
				return Response.json({ results: [{ id: 10, name: "Production", api_key: "env-key", project: 1 }] });
			}
			if (isProjectFeatures(path)) return Response.json({ results: [] });
			if (isProjectSegmentsCollection(path)) return Response.json({ results: [] });
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;
		try {
			const client = new FlagsmithAdminProvisionClient("admin-key", "http://flagsmith.test", { environmentKey: "env-key" });
			const result = await runFlagsmithSegmentSync(
				{ dryRun: true, delayMs: 0 },
				{ client, sleep: async () => undefined },
			);
			expect(result.exitCode).toBe(0);
			expect(result.summary.dry_run).toBe(true);
			expect(result.summary.segments_created).toBe(3);
			expect(result.summary.states_created).toBe(expectedStateCount());
			expect(result.summary.states_unchanged).toBe(0);
			expect(writes).toEqual([]);
			expect(result.lines.some(line => line.includes("Developer Plan"))).toBe(true);
			expect(result.lines.some(line => line.includes("Pro Plan"))).toBe(true);
			expect(result.lines.some(line => line.includes("Enterprise Plan"))).toBe(true);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("dry-run reports a rule drift as an update", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if ((path === "/api/v1/projects/" || path === "/api/v1/projects") && method === "GET") {
				return Response.json({ results: [{ id: 1, name: "EnvSync" }] });
			}
			if (path === "/api/v1/environments/env-key/" && method === "GET") {
				return Response.json({ id: 10, name: "Production", api_key: "env-key", project: 1 });
			}
			if (path.startsWith("/api/v1/environments/") && method === "GET") {
				return Response.json({ results: [{ id: 10, name: "Production", api_key: "env-key", project: 1 }] });
			}
			if (isProjectFeatures(path) && method === "GET") {
				return Response.json({
					results: featureKeysToProvision().map((name, index) => ({ id: index + 1, name, type: "STANDARD" })),
				});
			}
			if (isProjectSegmentsCollection(path) && method === "GET") {
				return Response.json({
					results: FLAGSMITH_PLAN_SEGMENTS.map((segment, index) => ({
						id: index + 11,
						name: segment.name,
						description: segment.description,
						rules: [],
					})),
				});
			}
			if (path.includes("/feature-segments/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (path.includes("/featurestates/") && method === "GET") {
				return Response.json({ results: [] });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;
		try {
			const client = new FlagsmithAdminProvisionClient("admin-key", "http://flagsmith.test", { environmentKey: "env-key" });
			const result = await runFlagsmithSegmentSync(
				{ dryRun: true, delayMs: 0 },
				{ client, sleep: async () => undefined },
			);
			expect(result.exitCode).toBe(0);
			expect(result.summary.segments_updated).toBe(3);
			expect(result.summary.segments_unchanged).toBe(0);
			expect(result.summary.states_created).toBe(expectedStateCount());
			expect(result.lines.some(line => line.includes("would update segment"))).toBe(true);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("paces every admin request including a failed one", async () => {
		const waits: number[] = [];
		let calls = 0;
		const originalFetch = globalThis.fetch;
		const originalNow = Date.now;
		let now = 1_700_000_000_000;
		Date.now = () => now;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			calls += 1;
			if (calls === 1) return Response.json({ detail: path }, { status: 500 });
			if (isProjectFeatures(path) && method === "GET") return Response.json({ results: [] });
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;
		try {
			const client = new FlagsmithAdminProvisionClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
				delayMs: 25,
				sleep: async ms => {
					waits.push(ms);
				},
			});
			await expect(client.listFeatures(1)).rejects.toThrow();
			await client.listFeatures(1);
			expect(waits).toEqual([25]);

			now = 1_800_000_000_000;
			const elapsedWaits: number[] = [];
			const elapsed = new FlagsmithAdminProvisionClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
				delayMs: 25,
				sleep: async ms => {
					elapsedWaits.push(ms);
				},
			});
			await elapsed.listFeatures(1);
			now += 10;
			await elapsed.listFeatures(1);
			expect(elapsedWaits).toEqual([15]);
		} finally {
			Date.now = originalNow;
			globalThis.fetch = originalFetch;
		}
	});

	test("apply refuses when the selected environment key does not match runtime", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async () => {
			throw new Error("Flagsmith must not be called when environment keys differ");
		}) as typeof fetch;
		try {
			const client = new FlagsmithAdminProvisionClient("admin-key", "http://flagsmith.test", {
				environmentKey: "selected-key",
				keyProvider: new StaticServerKeyProvider("runtime-key"),
			});
			const result = await runFlagsmithSegmentSync(
				{ dryRun: false, delayMs: 0 },
				{ client, sleep: async () => undefined },
			);
			expect(result.exitCode).toBe(1);
			expect(result.summary.failures).toBe(1);
			expect(result.lines.some(line => line.includes("does not match the runtime environment key"))).toBe(true);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("resolves the project from the runtime environment key", async () => {
		const featurePaths: string[] = [];
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if (path === "/api/v1/environments/env-key/" && method === "GET") {
				return Response.json({ id: 44, name: "Serving", api_key: "env-key", project: 2 });
			}
			if ((path === "/api/v1/projects/" || path === "/api/v1/projects") && method === "GET") {
				return Response.json({ results: [{ id: 1, name: "Wrong" }, { id: 2, name: "Serving" }] });
			}
			if (isProjectFeatures(path) && method === "GET") {
				featurePaths.push(path);
				return Response.json({ results: [] });
			}
			if (isProjectSegmentsCollection(path) && method === "GET") {
				return Response.json({ results: [] });
			}
			if (path.includes("/feature-segments/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (path.includes("/featurestates/") && method === "GET") {
				return Response.json({ results: [] });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;
		try {
			const client = new FlagsmithAdminProvisionClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
			});
			const result = await runFlagsmithSegmentSync(
				{ dryRun: true, delayMs: 0 },
				{ client, sleep: async () => undefined },
			);
			expect(result.exitCode).toBe(0);
			expect(featurePaths.every(path => path.includes("/projects/2/features/"))).toBe(true);
			expect(featurePaths.some(path => path.includes("/projects/1/features/"))).toBe(false);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
