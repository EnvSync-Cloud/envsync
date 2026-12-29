/**
 * E2E: Account passkeys — list and security payload against Atrium.
 *
 * Registration requires a live WebAuthn authenticator, so this flow checks
 * that the proxy routes exist and that an older Atrium without passkeys
 * still returns an empty list instead of failing sign-in settings.
 */
import { beforeAll, describe, expect, test } from "bun:test";

import { testRequest } from "../../helpers/request";
import { checkServiceHealth, seedE2EOrg, type E2ESeed } from "../helpers/real-auth";

let seed: E2ESeed;

beforeAll(async () => {
	await checkServiceHealth();
	seed = await seedE2EOrg();
});

describe("Account passkeys E2E", () => {
	test("GET /api/user/me/passkeys returns a list or a directory error", async () => {
		const res = await testRequest("/api/user/me/passkeys", {
			token: seed.masterUser.token,
		});
		expect([200, 502]).toContain(res.status);
		if (res.status === 200) {
			const body = await res.json<unknown>();
			expect(Array.isArray(body)).toBe(true);
		}
	});

	test("GET /api/user/me/security includes a passkeys array", async () => {
		const res = await testRequest("/api/user/me/security", {
			token: seed.masterUser.token,
		});
		expect([200, 502]).toContain(res.status);
		if (res.status === 200) {
			const body = await res.json<{ passkeys?: unknown; sign_in_methods?: unknown }>();
			expect(Array.isArray(body.passkeys)).toBe(true);
			expect(Array.isArray(body.sign_in_methods)).toBe(true);
		}
	});

	test("POST /api/user/me/passkeys/register/finish rejects a missing body", async () => {
		const res = await testRequest("/api/user/me/passkeys/register/finish", {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(res.status).toBe(400);
	});
});
