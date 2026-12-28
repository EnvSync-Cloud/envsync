import { beforeEach, describe, expect, mock, test } from "bun:test";

import { LogForwardingService } from "envsync-enterprise/services/log-forwarding.service.ts";

import { signTestJwt, verifySignedTestJwt } from "../helpers/signed-jwt";
import { cleanupDB, seedOrg, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: verifySignedTestJwt,
}));

const LOG_API_KEY = "dd-test-key-cut3-forward";

let seed: SeedOrgResult;

beforeEach(async () => {
	await cleanupDB();
	seed = await seedOrg();
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
	});
});

describe("log forwarding update and test-send", () => {
	test("updateConfig can disable a destination after create", async () => {
		const id = await LogForwardingService.createConfig({
			org_id: seed.org.id,
			name: "Datadog",
			provider_type: "datadog",
			config: { api_key: LOG_API_KEY, site: "datadoghq.com" },
			enabled: true,
		});
		const updated = await LogForwardingService.updateConfig({
			id,
			org_id: seed.org.id,
			enabled: false,
		});
		expect(updated.enabled).toBe(false);
		expect(JSON.stringify(updated)).not.toContain(LOG_API_KEY);
		expect(updated.config).not.toHaveProperty("api_key");

		const otherOrg = crypto.randomUUID();
		await expect(
			LogForwardingService.updateConfig({ id, org_id: otherOrg, enabled: true }),
		).rejects.toThrow(/does not belong/);
	});

	test("testSend posts a harmless event and never returns stored credentials", async () => {
		const seenBodies: string[] = [];
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (_url, init) => {
			seenBodies.push(String(init?.body ?? ""));
			return new Response("", { status: 202 });
		}) as typeof fetch;

		try {
			const id = await LogForwardingService.createConfig({
				org_id: seed.org.id,
				name: "Datadog",
				provider_type: "datadog",
				config: { api_key: LOG_API_KEY, site: "datadoghq.com" },
			});
			const result = await LogForwardingService.testSend({
				id,
				org_id: seed.org.id,
				user_id: seed.masterUser.id,
			});
			expect(result).toEqual({ ok: true });
			expect(JSON.stringify(result)).not.toContain(LOG_API_KEY);
			expect(seenBodies.join("")).toContain("log_forwarding_tested");
			expect(seenBodies.join("")).toContain("EnvSync log-forwarding test event");
			expect(seenBodies.join("")).not.toContain(LOG_API_KEY);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("testSend reports destination failure without leaking credentials", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async () => new Response("nope", { status: 403 })) as typeof fetch;
		try {
			const id = await LogForwardingService.createConfig({
				org_id: seed.org.id,
				name: "Datadog",
				provider_type: "datadog",
				config: { api_key: LOG_API_KEY, site: "datadoghq.com" },
			});
			const result = await LogForwardingService.testSend({
				id,
				org_id: seed.org.id,
				user_id: seed.masterUser.id,
			});
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error).toMatch(/403/);
				expect(result.error).not.toContain(LOG_API_KEY);
			}
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("HTTP PATCH disables a destination and POST /test does not leak credentials", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async () => new Response("", { status: 202 })) as typeof fetch;
		try {
			const created = await testRequest("/api/log_forwarding", {
				method: "POST",
				surface: "management",
				token: await signTestJwt(seed.masterUser.authServiceId),
				body: {
					name: "HTTP Datadog",
					provider_type: "datadog",
					config: { api_key: LOG_API_KEY, site: "datadoghq.com" },
					enabled: true,
				},
			});
			expect(created.status).toBe(201);
			const createdBody = await created.json<{ id: string; enabled: boolean }>();
			expect(createdBody.enabled).toBe(true);

			const patched = await testRequest(`/api/log_forwarding/${createdBody.id}`, {
				method: "PATCH",
				surface: "management",
				token: await signTestJwt(seed.masterUser.authServiceId),
				body: { enabled: false },
			});
			expect(patched.status).toBe(200);
			expect((await patched.json<{ enabled: boolean }>()).enabled).toBe(false);

			const tested = await testRequest(`/api/log_forwarding/${createdBody.id}/test`, {
				method: "POST",
				surface: "management",
				token: await signTestJwt(seed.masterUser.authServiceId),
			});
			expect(tested.status).toBe(200);
			const testedBody = await tested.json<{ ok: boolean; error?: string }>();
			expect(testedBody.ok).toBe(true);
			expect(JSON.stringify(testedBody)).not.toContain(LOG_API_KEY);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
