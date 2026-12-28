/**
 * E2E: Flagsmith kill-switch vs entitlement fallback.
 *
 * Uses a throwing client for degraded fallback and a local HTTP mock for
 * explicit-off. CI does not need a Flagsmith container.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";

import { testRequest } from "../../helpers/request";
import { checkServiceHealth, seedE2EOrg, type E2ESeed } from "../helpers/real-auth";
import { HttpFlagsmithClient, StaticServerKeyProvider } from "@/services/feature-flags.client";
import { FeatureFlagsService, FeatureFlagsTestOverrides } from "@/services/feature-flags.service";

let seed: E2ESeed;

beforeAll(async () => {
	await checkServiceHealth();
	seed = await seedE2EOrg();
});

afterEach(() => {
	FeatureFlagsTestOverrides.client = null;
	FeatureFlagsService.resetForTests();
});

function startFlagsmithIdentityMock(enabled: boolean): { url: string; stop: () => void } {
	const server = Bun.serve({
		port: 0,
		fetch(req) {
			const url = new URL(req.url);
			if (url.pathname === "/api/v1/identities/" && req.method === "POST") {
				return Response.json({
					identifier: url.searchParams.get("identifier") ?? seed.org.id,
					flags: [
						{
							feature: { name: "mcp_server", type: "STANDARD" },
							enabled,
						},
					],
				});
			}
			if (url.pathname === "/api/v1/flags/" && req.method === "GET") {
				return Response.json({
					flags: [{ feature: { name: "mcp_server", type: "STANDARD" }, enabled }],
				});
			}
			return new Response("not found", { status: 404 });
		},
	});
	return {
		url: `http://127.0.0.1:${server.port}`,
		stop: () => server.stop(true),
	};
}

describe("Flagsmith kill-switch E2E", () => {
	test("degraded Flagsmith falls back to entitlement and returns 200", async () => {
		FeatureFlagsTestOverrides.client = {
			listFlags: async () => {
				throw new Error("Flagsmith unconfigured");
			},
			evaluateIdentity: async () => {
				throw new Error("Flagsmith unconfigured");
			},
		};
		FeatureFlagsService.resetForTests();
		const res = await testRequest("/api/mcp/agent-dcr", { token: seed.masterUser.token });
		expect(res.status).toBe(200);
		const body = await res.json<{ agent_dcr_registration?: boolean }>();
		expect(body).toHaveProperty("agent_dcr_registration");
	});

	test("live explicit off returns 403 FEATURE_FLAG_DISABLED", async () => {
		const mock = startFlagsmithIdentityMock(false);
		FeatureFlagsTestOverrides.client = new HttpFlagsmithClient(
			new StaticServerKeyProvider("e2e-env-key"),
			mock.url,
		);
		FeatureFlagsService.resetForTests();
		try {
			const res = await testRequest("/api/mcp/agent-dcr", { token: seed.masterUser.token });
			expect(res.status).toBe(403);
			const body = await res.json<{ code?: string }>();
			expect(body.code).toBe("FEATURE_FLAG_DISABLED");
		} finally {
			mock.stop();
		}
	});
});
