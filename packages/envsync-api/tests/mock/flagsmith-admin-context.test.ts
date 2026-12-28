import { describe, expect, test } from "bun:test";

import { StaticServerKeyProvider } from "@/services/feature-flags.client";
import {
	assertFlagsmithEnvironmentMatchesRuntime,
	resolveFlagsmithServingContext,
} from "@/services/flagsmith-admin-context";

describe("assertFlagsmithEnvironmentMatchesRuntime", () => {
	test("allows a selected key that matches runtime", () => {
		expect(() =>
			assertFlagsmithEnvironmentMatchesRuntime({
				selectedKey: "env-key",
				runtimeKey: "env-key",
				requireRuntimeMatch: true,
			}),
		).not.toThrow();
	});

	test("refuses apply when the selected key differs from runtime", () => {
		expect(() =>
			assertFlagsmithEnvironmentMatchesRuntime({
				selectedKey: "selected-key",
				runtimeKey: "runtime-key",
				requireRuntimeMatch: true,
			}),
		).toThrow("does not match the runtime environment key");
	});

	test("refuses apply when the runtime environment key is missing", () => {
		expect(() =>
			assertFlagsmithEnvironmentMatchesRuntime({
				selectedKey: "selected-key",
				runtimeKey: null,
				requireRuntimeMatch: true,
			}),
		).toThrow("runtime environment key is not configured");
	});

	test("dry-run may inspect a selected key that differs from runtime", () => {
		expect(() =>
			assertFlagsmithEnvironmentMatchesRuntime({
				selectedKey: "selected-key",
				runtimeKey: "runtime-key",
				requireRuntimeMatch: false,
			}),
		).not.toThrow();
	});
});

describe("resolveFlagsmithServingContext", () => {
	test("looks up project and environment from the runtime environment key", async () => {
		const paths: string[] = [];
		const serving = await resolveFlagsmithServingContext({
			baseUrl: "http://flagsmith.test",
			environmentKey: "env-key",
			request: async (_method, path) => {
				paths.push(path);
				if (path === "/api/v1/environments/env-key/") {
					return { id: 44, name: "Serving", api_key: "env-key", project: 2 };
				}
				throw new Error(`unexpected ${path}`);
			},
		});
		expect(serving).toEqual({ projectId: 2, environmentId: 44, apiKey: "env-key" });
		expect(paths).toEqual(["/api/v1/environments/env-key/"]);
	});

	test("scans projects when the by-key resource is missing", async () => {
		const serving = await resolveFlagsmithServingContext({
			baseUrl: "http://flagsmith.test",
			environmentKey: "env-key",
			request: async (_method, path) => {
				if (path === "/api/v1/environments/env-key/") {
					return { results: [] };
				}
				if (path === "/api/v1/projects/") {
					return { results: [{ id: 1, name: "A" }, { id: 2, name: "B" }] };
				}
				if (path === "/api/v1/environments/?project=1") {
					return { results: [{ id: 9, name: "Other", api_key: "other-key", project: 1 }] };
				}
				if (path === "/api/v1/environments/?project=2") {
					return { results: [{ id: 44, name: "Serving", api_key: "env-key", project: 2 }] };
				}
				throw new Error(`unexpected ${path}`);
			},
		});
		expect(serving).toEqual({ projectId: 2, environmentId: 44, apiKey: "env-key" });
	});

	test("refuses when an explicit environment key does not match the runtime provider", async () => {
		await expect(
			resolveFlagsmithServingContext({
				baseUrl: "http://flagsmith.test",
				environmentKey: "selected-key",
				keyProvider: new StaticServerKeyProvider("runtime-key"),
				requireRuntimeMatch: true,
				request: async () => {
					throw new Error("must not call Flagsmith");
				},
			}),
		).rejects.toThrow("does not match the runtime environment key");
	});
});
