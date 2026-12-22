import { describe, expect, test } from "bun:test";

import { FlagsmithAdminEntitlementClient } from "@/services/flagsmith-admin-entitlement.client";
import { templateDocumentForPlan } from "@/services/flagsmith-plan-segments";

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

describe("FlagsmithAdminEntitlementClient.write", () => {
	test("rejects before creating an identity when a required feature is missing", async () => {
		const identityCalls: string[] = [];
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path, url } = parseFlagsmith(input, init);
			if (path.includes("/identities/")) {
				identityCalls.push(`${method} ${url}`);
				return Response.json({ results: [] });
			}
			if (path.startsWith("/api/v1/environments/") && method === "GET") {
				return Response.json({ results: [{ id: 10, name: "Production", api_key: "env-key" }] });
			}
			if (path === "/api/v1/projects/1/features/" && method === "GET") {
				return Response.json({ results: [{ id: 1, name: "plan" }] });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;

		const document = templateDocumentForPlan("plus");
		document.flags.agentic_vault = { enabled: true, value: null };
		try {
			const client = new FlagsmithAdminEntitlementClient("admin-key", "http://flagsmith.test");
			await expect(client.write("org-plus", document)).rejects.toThrow(
				"Flagsmith project is missing required features: agentic_vault",
			);
			expect(identityCalls).toEqual([]);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("paces snapshot reads", async () => {
		const waits: number[] = [];
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if (path.startsWith("/api/v1/environments/") && method === "GET" && !path.includes("/identities/")) {
				return Response.json({ results: [{ id: 10, name: "Production", api_key: "env-key" }] });
			}
			if (path.includes("/identities/") && method === "GET") {
				return Response.json({ results: [] });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;
		try {
			const client = new FlagsmithAdminEntitlementClient("admin-key", "http://flagsmith.test", {
				delayMs: 20,
				sleep: async ms => {
					waits.push(ms);
				},
			});
			await client.snapshot("org-plus");
			expect(waits.length).toBeGreaterThanOrEqual(1);
			expect(waits.every(wait => wait >= 20)).toBe(true);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
