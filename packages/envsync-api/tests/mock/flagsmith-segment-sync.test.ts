import { describe, expect, test } from "bun:test";

import { FlagsmithAdminProvisionClient } from "@/services/flagsmith-admin-provision.client";
import {
	featureKeysToProvision,
	parseFlagsmithSegmentArgs,
	runFlagsmithSegmentSync,
} from "@/services/flagsmith-segment-sync";
import { FLAGSMITH_PLAN_SEGMENTS } from "@/services/flagsmith-plan-segments";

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
			const url = String(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
			const method = init?.method ?? "GET";
			if (url.includes("/api/v1/projects/") && method === "GET" && !url.includes("/features")) {
				return Response.json({ results: [{ id: 1, name: "EnvSync" }] });
			}
			if (url.includes("/api/v1/environments/") && method === "GET") {
				return Response.json({ results: [{ id: 10, name: "Production", api_key: "env-key" }] });
			}
			if (url.includes("/features/") && method === "GET") {
				return Response.json({
					results: [...features.entries()].map(([name, id]) => ({ id, name, type: "STANDARD" })),
				});
			}
			if (url.includes("/features/") && method === "POST") {
				const body = JSON.parse(String(init?.body ?? "{}")) as { name?: string };
				const id = nextId++;
				features.set(body.name ?? "", id);
				created.push(`feature:${body.name}`);
				return Response.json({ id, name: body.name });
			}
			if (url.includes("/api/v1/segments/") && method === "GET") {
				return Response.json({
					results: [...segments.entries()].map(([name, id]) => ({ id, name, rules: [] })),
				});
			}
			if (url.endsWith("/api/v1/segments/") && method === "POST") {
				const body = JSON.parse(String(init?.body ?? "{}")) as { name?: string };
				const id = nextId++;
				segments.set(body.name ?? "", id);
				created.push(`segment:${body.name}`);
				return Response.json({ id, name: body.name });
			}
			if (url.includes("/feature-segments/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (url.includes("/feature-segments/") && method === "POST") {
				return Response.json({ id: nextId++ });
			}
			if (url.includes("/featurestates/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (url.includes("/featurestates/") && method === "POST") {
				created.push("state");
				return Response.json({ id: nextId++ });
			}
			return Response.json({ detail: url }, { status: 404 });
		}) as typeof fetch;

		try {
			const client = new FlagsmithAdminProvisionClient("admin-key", "http://flagsmith.test");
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
			expect(FLAGSMITH_PLAN_SEGMENTS).toHaveLength(3);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("dry-run lists the three plan segments without writing", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
			if (url.includes("/api/v1/projects/") && !url.includes("/features")) {
				return Response.json({ results: [{ id: 1, name: "EnvSync" }] });
			}
			if (url.includes("/api/v1/environments/")) {
				return Response.json({ results: [{ id: 10, name: "Production", api_key: "env-key" }] });
			}
			if (url.includes("/features/")) return Response.json({ results: [] });
			if (url.includes("/api/v1/segments/")) return Response.json({ results: [] });
			return Response.json({ detail: url }, { status: 404 });
		}) as typeof fetch;
		try {
			const client = new FlagsmithAdminProvisionClient("admin-key", "http://flagsmith.test");
			const result = await runFlagsmithSegmentSync(
				{ dryRun: true, delayMs: 0 },
				{ client, sleep: async () => undefined },
			);
			expect(result.exitCode).toBe(0);
			expect(result.summary.dry_run).toBe(true);
			expect(result.summary.segments_created).toBe(3);
			expect(result.lines.some(line => line.includes("Developer Plan"))).toBe(true);
			expect(result.lines.some(line => line.includes("Pro Plan"))).toBe(true);
			expect(result.lines.some(line => line.includes("Enterprise Plan"))).toBe(true);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
