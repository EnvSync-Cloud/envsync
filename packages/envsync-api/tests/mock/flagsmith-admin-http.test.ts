import { describe, expect, test } from "bun:test";

import { listFlagsmithAdminRows, pathFromFlagsmithUrl } from "@/services/flagsmith-admin-http";

describe("pathFromFlagsmithUrl", () => {
	test("strips a configured path prefix from an absolute next URL", () => {
		expect(
			pathFromFlagsmithUrl(
				"https://flags.example/flagsmith/api/v1/projects/2/features/?page=2",
				"https://flags.example/flagsmith",
			),
		).toBe("/api/v1/projects/2/features/?page=2");
	});

	test("keeps an origin-only base as a root-relative path", () => {
		expect(
			pathFromFlagsmithUrl(
				"http://flagsmith.test/api/v1/projects/2/features/?page=2",
				"http://flagsmith.test",
			),
		).toBe("/api/v1/projects/2/features/?page=2");
	});

	test("leaves a root-relative API path unchanged", () => {
		expect(
			pathFromFlagsmithUrl("/api/v1/projects/2/features/?page=2", "https://flags.example/flagsmith"),
		).toBe("/api/v1/projects/2/features/?page=2");
	});

	test("strips the prefix from an absolute path that already includes it", () => {
		expect(
			pathFromFlagsmithUrl(
				"/flagsmith/api/v1/projects/2/features/?page=2",
				"https://flags.example/flagsmith",
			),
		).toBe("/api/v1/projects/2/features/?page=2");
	});
});

describe("listFlagsmithAdminRows", () => {
	test("requests page two relative to the configured base path", async () => {
		const paths: string[] = [];
		const baseUrl = "https://flags.example/flagsmith";
		const rows = await listFlagsmithAdminRows("/api/v1/projects/2/features/", {
			baseUrl,
			request: async (_method, path) => {
				paths.push(path);
				if (path.includes("page=2")) {
					return { results: [{ id: 2, name: "b" }] };
				}
				return {
					results: [{ id: 1, name: "a" }],
					next: `${baseUrl}/api/v1/projects/2/features/?page=2`,
				};
			},
		});
		expect(paths).toEqual(["/api/v1/projects/2/features/", "/api/v1/projects/2/features/?page=2"]);
		expect(rows.map(row => row.name)).toEqual(["a", "b"]);
	});
});
