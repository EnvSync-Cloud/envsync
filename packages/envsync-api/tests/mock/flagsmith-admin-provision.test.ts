import { describe, expect, test } from "bun:test";

import { FlagsmithAdminProvisionClient } from "@/services/flagsmith-admin-provision.client";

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

describe("FlagsmithAdminProvisionClient.ensureSegmentFeatureState", () => {
	test("POSTs a nested 2.299 feature_state_value object", async () => {
		const posts: unknown[] = [];
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if (path.includes("/feature-segments/") && method === "GET") {
				return Response.json({ results: [{ id: 4, feature: 2, segment: 11, environment: 10 }] });
			}
			if (path.includes("/featurestates/") && method === "GET") {
				return Response.json({ results: [] });
			}
			if (path === "/api/v1/features/featurestates/" && method === "POST") {
				posts.push(JSON.parse(String(init?.body ?? "{}")));
				return Response.json({ id: 9 });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;

		try {
			const client = new FlagsmithAdminProvisionClient("admin-key", "http://flagsmith.test");
			const result = await client.ensureSegmentFeatureState({
				environmentId: 10,
				featureId: 2,
				segmentId: 11,
				enabled: false,
				value: "30",
			});
			expect(result).toBe("created");
			expect(posts).toEqual([
				{
					feature: 2,
					enabled: false,
					feature_state_value: {
						type: "unicode",
						string_value: "30",
						integer_value: null,
						boolean_value: null,
					},
					feature_segment: 4,
					environment: 10,
				},
			]);
			expect(typeof (posts[0] as { feature_state_value: unknown }).feature_state_value).toBe(
				"object",
			);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("is unchanged when the live nested object matches the desired value", async () => {
		const writes: string[] = [];
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if (method !== "GET") writes.push(`${method} ${path}`);
			if (path.includes("/feature-segments/") && method === "GET") {
				return Response.json({ results: [{ id: 4, feature: 2, segment: 11, environment: 10 }] });
			}
			if (path.includes("/featurestates/") && method === "GET") {
				return Response.json({
					results: [
						{
							id: 9,
							feature: 2,
							enabled: false,
							feature_segment: 4,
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
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;

		try {
			const client = new FlagsmithAdminProvisionClient("admin-key", "http://flagsmith.test");
			const result = await client.ensureSegmentFeatureState({
				environmentId: 10,
				featureId: 2,
				segmentId: 11,
				enabled: false,
				value: "30",
			});
			expect(result).toBe("unchanged");
			expect(writes).toEqual([]);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("is unchanged when a legacy scalar feature_state_value matches", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if (path.includes("/feature-segments/") && method === "GET") {
				return Response.json({ results: [{ id: 4, feature: 2, segment: 11, environment: 10 }] });
			}
			if (path.includes("/featurestates/") && method === "GET") {
				return Response.json({
					results: [
						{ id: 9, feature: 2, enabled: false, feature_segment: 4, feature_state_value: "30" },
					],
				});
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;

		try {
			const client = new FlagsmithAdminProvisionClient("admin-key", "http://flagsmith.test");
			await expect(
				client.ensureSegmentFeatureState({
					environmentId: 10,
					featureId: 2,
					segmentId: 11,
					enabled: false,
					value: "30",
				}),
			).resolves.toBe("unchanged");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("PATCHes a nested object when the stored value drifted", async () => {
		const patches: unknown[] = [];
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const { method, path } = parseFlagsmith(input, init);
			if (path.includes("/feature-segments/") && method === "GET") {
				return Response.json({ results: [{ id: 4, feature: 2, segment: 11, environment: 10 }] });
			}
			if (path.includes("/featurestates/") && method === "GET") {
				return Response.json({
					results: [
						{
							id: 9,
							feature: 2,
							enabled: false,
							feature_segment: 4,
							feature_state_value: {
								type: "unicode",
								string_value: "3",
								integer_value: null,
								boolean_value: null,
							},
						},
					],
				});
			}
			if (path === "/api/v1/features/featurestates/9/" && method === "PATCH") {
				patches.push(JSON.parse(String(init?.body ?? "{}")));
				return Response.json({ id: 9 });
			}
			return Response.json({ detail: path }, { status: 404 });
		}) as typeof fetch;

		try {
			const client = new FlagsmithAdminProvisionClient("admin-key", "http://flagsmith.test");
			const result = await client.ensureSegmentFeatureState({
				environmentId: 10,
				featureId: 2,
				segmentId: 11,
				enabled: false,
				value: "30",
			});
			expect(result).toBe("updated");
			expect(patches).toEqual([
				{
					enabled: false,
					feature_state_value: {
						type: "unicode",
						string_value: "30",
						integer_value: null,
						boolean_value: null,
					},
					environment: 10,
				},
			]);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
