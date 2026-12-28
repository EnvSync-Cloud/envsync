import { describe, expect, test } from "bun:test";

import { FlagsmithAdminEntitlementClient } from "@/services/flagsmith-admin-entitlement.client";
import { templateDocumentForPlan } from "@/services/flagsmith-plan-segments";

function parseFlagsmith(input: RequestInfo | URL, init?: RequestInit) {
	const url = String(
		typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
	);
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
			if (path === "/api/v1/environments/env-key/" && method === "GET") {
				return Response.json({ id: 10, name: "Production", api_key: "env-key", project: 2 });
			}
			if (path.startsWith("/api/v1/environments/") && method === "GET") {
				return Response.json({
					results: [{ id: 10, name: "Production", api_key: "env-key", project: 2 }],
				});
			}
			if (path === "/api/v1/projects/2/features/" && method === "GET") {
				return Response.json({ results: [{ id: 1, name: "plan" }] });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;

		const document = templateDocumentForPlan("plus");
		document.flags.agentic_vault = { enabled: true, value: null };
		try {
			const client = new FlagsmithAdminEntitlementClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
			});
			await expect(client.write("org-plus", document)).rejects.toThrow(
				"Flagsmith project is missing required features: agentic_vault",
			);
			expect(identityCalls).toEqual([]);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("paces snapshot reads", async () => {
		const originalFetch = globalThis.fetch;
		const originalNow = Date.now;
		let now = 1_700_000_000_000;
		let advanceMs = 0;
		Date.now = () => now;
		const flagsmithFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if (path === "/api/v1/environments/env-key/" && method === "GET") {
				return Response.json({ id: 10, name: "Production", api_key: "env-key", project: 2 });
			}
			if (
				path.startsWith("/api/v1/environments/") &&
				method === "GET" &&
				!path.includes("/identities/")
			) {
				return Response.json({
					results: [{ id: 10, name: "Production", api_key: "env-key", project: 2 }],
				});
			}
			if (path.includes("/identities/") && method === "GET") {
				return Response.json({ results: [] });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const response = await flagsmithFetch(input, init);
			now += advanceMs;
			return response;
		}) as typeof fetch;
		try {
			const frozenWaits: number[] = [];
			const frozen = new FlagsmithAdminEntitlementClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
				delayMs: 20,
				sleep: async ms => {
					frozenWaits.push(ms);
				},
			});
			await frozen.snapshot("org-plus");
			expect(frozenWaits).toEqual([20]);

			now = 1_800_000_000_000;
			advanceMs = 5;
			const elapsedWaits: number[] = [];
			const elapsed = new FlagsmithAdminEntitlementClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
				delayMs: 20,
				sleep: async ms => {
					elapsedWaits.push(ms);
				},
			});
			await elapsed.snapshot("org-plus");
			expect(elapsedWaits).toEqual([15]);
		} finally {
			Date.now = originalNow;
			globalThis.fetch = originalFetch;
		}
	});

	test("loads required features from later feature pages", async () => {
		const featureUrls: string[] = [];
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path, url } = parseFlagsmith(input, init);
			if (path === "/api/v1/environments/env-key/" && method === "GET") {
				return Response.json({ id: 10, name: "Production", api_key: "env-key", project: 2 });
			}
			if (path === "/api/v1/projects/2/features/" && method === "GET") {
				featureUrls.push(url);
				if (url.includes("page=2")) {
					return Response.json({ results: [{ id: 2, name: "agentic_vault" }] });
				}
				return Response.json({
					results: [{ id: 1, name: "plan" }],
					next: "http://flagsmith.test/api/v1/projects/2/features/?page=2",
				});
			}
			if (path.includes("/identities/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (
				path.includes("/identities/") &&
				method === "POST" &&
				!path.includes("featurestates") &&
				!path.includes("traits")
			) {
				return Response.json({ id: 7, identifier: "org-plus" });
			}
			if (
				path.includes("/traits/") &&
				(method === "GET" || method === "POST" || method === "PUT")
			) {
				return Response.json({ results: [] });
			}
			if (
				path.includes("/featurestates/") &&
				(method === "GET" || method === "POST" || method === "PUT" || method === "PATCH")
			) {
				return Response.json({ results: [], id: 9 });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;

		const document = templateDocumentForPlan("plus");
		document.flags.agentic_vault = { enabled: true, value: null };
		try {
			const client = new FlagsmithAdminEntitlementClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
			});
			await client.write("org-plus", document);
			expect(featureUrls.some(url => url.includes("page=2"))).toBe(true);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("follows next without duplicating a configured path prefix", async () => {
		const featureUrls: string[] = [];
		const originalFetch = globalThis.fetch;
		const base = "http://flagsmith.test/flagsmith";
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path, url } = parseFlagsmith(input, init);
			if (path.endsWith("/api/v1/environments/env-key/") && method === "GET") {
				return Response.json({ id: 10, name: "Production", api_key: "env-key", project: 2 });
			}
			if (path.includes("/api/v1/projects/2/features/") && method === "GET") {
				featureUrls.push(url);
				if (url.includes("page=2")) {
					return Response.json({ results: [{ id: 2, name: "agentic_vault" }] });
				}
				return Response.json({
					results: [{ id: 1, name: "plan" }],
					next: `${base}/api/v1/projects/2/features/?page=2`,
				});
			}
			if (path.includes("/identities/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (
				path.includes("/identities/") &&
				method === "POST" &&
				!path.includes("featurestates") &&
				!path.includes("traits")
			) {
				return Response.json({ id: 7, identifier: "org-plus" });
			}
			if (
				path.includes("/traits/") &&
				(method === "GET" || method === "POST" || method === "PUT")
			) {
				return Response.json({ results: [] });
			}
			if (
				path.includes("/featurestates/") &&
				(method === "GET" || method === "POST" || method === "PUT" || method === "PATCH")
			) {
				return Response.json({ results: [], id: 9 });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;

		const document = templateDocumentForPlan("plus");
		document.flags.agentic_vault = { enabled: true, value: null };
		try {
			const client = new FlagsmithAdminEntitlementClient("admin-key", base, {
				environmentKey: "env-key",
			});
			await client.write("org-plus", document);
			expect(featureUrls).toContain(`${base}/api/v1/projects/2/features/?page=2`);
			expect(featureUrls.some(url => url.includes("/flagsmith/flagsmith/"))).toBe(false);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});

describe("FlagsmithAdminEntitlementClient.read", () => {
	function plusIdentityFetch(featureStates: Response): typeof fetch {
		return (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if (path === "/api/v1/environments/env-key/" && method === "GET") {
				return Response.json({ id: 10, name: "Production", api_key: "env-key", project: 2 });
			}
			if (path === "/api/v1/projects/2/features/" && method === "GET") {
				return Response.json({
					results: [
						{ id: 1, name: "plan" },
						{ id: 2, name: "max_members" },
					],
				});
			}
			if (path.includes("/identities/") && path.includes("/featurestates/") && method === "GET") {
				return featureStates;
			}
			if (path.includes("/identities/") && path.includes("/traits/") && method === "GET") {
				return Response.json({ results: [{ trait_key: "plan", trait_value: "plus" }] });
			}
			if (path.includes("/identities/") && method === "GET") {
				return Response.json({ results: [{ id: 7, identifier: "org-plus" }] });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;
	}

	test("rejects an unreadable feature-state body instead of catalog defaults", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = plusIdentityFetch(
			new Response("{", { status: 200, headers: { "Content-Type": "application/json" } }),
		);
		try {
			const client = new FlagsmithAdminEntitlementClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
			});
			await expect(client.read("org-plus")).rejects.toMatchObject({
				code: "FLAGSMITH_UNAVAILABLE",
			});
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("rejects an invalid feature-state payload instead of an empty override list", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = plusIdentityFetch(Response.json({ detail: "not a list" }));
		try {
			const client = new FlagsmithAdminEntitlementClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
			});
			await expect(client.read("org-plus")).rejects.toMatchObject({
				code: "FLAGSMITH_UNAVAILABLE",
			});
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("treats a validated empty feature-state list as catalog defaults", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = plusIdentityFetch(Response.json({ results: [] }));
		try {
			const client = new FlagsmithAdminEntitlementClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
			});
			const document = await client.read("org-plus");
			expect(document?.flags.plan?.value).toBe("plus");
			expect(document?.flags.max_members?.value).toBe("30");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("reads a nested 2.299 feature_state_value as the stored cap", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = plusIdentityFetch(
			Response.json({
				results: [
					{
						id: 21,
						feature: 2,
						enabled: false,
						feature_state_value: {
							type: "unicode",
							string_value: "100",
							integer_value: null,
							boolean_value: null,
						},
					},
				],
			}),
		);
		try {
			const client = new FlagsmithAdminEntitlementClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
			});
			const document = await client.read("org-plus");
			expect(document?.flags.max_members).toEqual({ enabled: false, value: "100" });
			expect(document?.flags.plan?.value).toBe("plus");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("reads typed 2.299 trait rows without scalar trait_value", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if (path === "/api/v1/environments/env-key/" && method === "GET") {
				return Response.json({ id: 10, name: "Production", api_key: "env-key", project: 2 });
			}
			if (path === "/api/v1/projects/2/features/" && method === "GET") {
				return Response.json({ results: [{ id: 1, name: "plan" }] });
			}
			if (path.includes("/identities/") && path.includes("/featurestates/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (path.includes("/identities/") && path.includes("/traits/") && method === "GET") {
				return Response.json({
					results: [
						{
							id: 3,
							trait_key: "plan",
							value_type: "unicode",
							string_value: "plus",
							integer_value: null,
							boolean_value: null,
							float_value: null,
						},
						{
							id: 4,
							trait_key: "org_slug",
							value_type: "unicode",
							string_value: "acme",
							integer_value: null,
							boolean_value: null,
							float_value: null,
						},
					],
				});
			}
			if (path.includes("/identities/") && method === "GET") {
				return Response.json({ results: [{ id: 7, identifier: "org-plus" }] });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;
		try {
			const client = new FlagsmithAdminEntitlementClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
			});
			const snapshot = await client.snapshot("org-plus");
			expect(snapshot?.traits).toEqual({ plan: "plus", org_slug: "acme" });
			expect(snapshot?.document.flags.plan?.value).toBe("plus");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});

describe("FlagsmithAdminEntitlementClient.write payloads", () => {
	test("posts typed traits and nested feature_state_value for Flagsmith 2.299", async () => {
		const traitBodies: unknown[] = [];
		const stateBodies: Array<{ method: string; path: string; body: unknown }> = [];
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if (path === "/api/v1/environments/env-key/" && method === "GET") {
				return Response.json({ id: 10, name: "Production", api_key: "env-key", project: 2 });
			}
			if (path === "/api/v1/projects/2/features/" && method === "GET") {
				return Response.json({
					results: [
						{ id: 1, name: "plan" },
						{ id: 2, name: "max_members" },
					],
				});
			}
			if (path.includes("/identities/") && path.includes("/traits/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (path.includes("/identities/") && path.includes("/traits/") && method === "POST") {
				traitBodies.push(JSON.parse(String(init?.body ?? "{}")));
				return Response.json({ id: 3 });
			}
			if (path.includes("/identities/") && path.includes("/featurestates/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (path.includes("/identities/") && method === "GET") {
				return Response.json({ results: [{ id: 7, identifier: "org-plus" }] });
			}
			if (path === "/api/v1/features/featurestates/" && method === "POST") {
				stateBodies.push({ method, path, body: JSON.parse(String(init?.body ?? "{}")) });
				return Response.json({ id: 9 });
			}
			if (path.startsWith("/api/v1/features/featurestates/") && method === "PATCH") {
				stateBodies.push({ method, path, body: JSON.parse(String(init?.body ?? "{}")) });
				return Response.json({ id: 9 });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;

		const document = templateDocumentForPlan("plus");
		document.flags.max_members = { enabled: false, value: "100" };
		try {
			const client = new FlagsmithAdminEntitlementClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
			});
			await client.write("org-plus", document, { org_slug: "acme" });
			expect(traitBodies).toEqual(
				expect.arrayContaining([
					{
						trait_key: "plan",
						value_type: "unicode",
						string_value: "plus",
						integer_value: null,
						boolean_value: null,
						float_value: null,
					},
					{
						trait_key: "org_id",
						value_type: "unicode",
						string_value: "org-plus",
						integer_value: null,
						boolean_value: null,
						float_value: null,
					},
					{
						trait_key: "org_slug",
						value_type: "unicode",
						string_value: "acme",
						integer_value: null,
						boolean_value: null,
						float_value: null,
					},
				]),
			);
			for (const body of traitBodies) {
				expect(body).not.toHaveProperty("trait_value");
			}
			expect(stateBodies).toHaveLength(1);
			expect(stateBodies[0]?.method).toBe("POST");
			expect(stateBodies[0]?.body).toEqual({
				feature: 2,
				enabled: false,
				feature_state_value: {
					type: "unicode",
					string_value: "100",
					integer_value: null,
					boolean_value: null,
				},
				environment: 10,
				identity: 7,
			});
			expect(
				typeof (stateBodies[0]?.body as { feature_state_value: unknown }).feature_state_value,
			).toBe("object");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("PATCHes an existing identity feature state with environment context", async () => {
		const stateBodies: Array<{ method: string; path: string; body: unknown }> = [];
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if (path === "/api/v1/environments/env-key/" && method === "GET") {
				return Response.json({ id: 10, name: "Production", api_key: "env-key", project: 2 });
			}
			if (path === "/api/v1/projects/2/features/" && method === "GET") {
				return Response.json({
					results: [
						{ id: 1, name: "plan" },
						{ id: 2, name: "max_members" },
					],
				});
			}
			if (path.includes("/identities/") && path.includes("/traits/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (path.includes("/identities/") && path.includes("/traits/") && method === "POST") {
				return Response.json({ id: 3 });
			}
			if (path.includes("/identities/") && path.includes("/featurestates/") && method === "GET") {
				return Response.json({
					results: [
						{
							id: 21,
							feature: 2,
							enabled: false,
							feature_state_value: {
								type: "unicode",
								string_value: "30",
								integer_value: null,
								boolean_value: null,
							},
						},
					],
				});
			}
			if (path.includes("/identities/") && method === "GET") {
				return Response.json({ results: [{ id: 7, identifier: "org-plus" }] });
			}
			if (path === "/api/v1/features/featurestates/" && method === "POST") {
				stateBodies.push({ method, path, body: JSON.parse(String(init?.body ?? "{}")) });
				return Response.json({ id: 21 });
			}
			if (path.startsWith("/api/v1/features/featurestates/") && method === "PATCH") {
				stateBodies.push({ method, path, body: JSON.parse(String(init?.body ?? "{}")) });
				return Response.json({ id: 21 });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;

		const document = templateDocumentForPlan("plus");
		document.flags.max_members = { enabled: false, value: "100" };
		try {
			const client = new FlagsmithAdminEntitlementClient("admin-key", "http://flagsmith.test", {
				environmentKey: "env-key",
			});
			await client.write("org-plus", document);
			expect(stateBodies).toEqual([
				{
					method: "PATCH",
					path: "/api/v1/features/featurestates/21/",
					body: {
						enabled: false,
						feature_state_value: {
							type: "unicode",
							string_value: "100",
							integer_value: null,
							boolean_value: null,
						},
						environment: 10,
					},
				},
			]);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
