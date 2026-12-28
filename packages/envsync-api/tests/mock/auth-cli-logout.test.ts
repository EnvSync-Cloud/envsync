import { afterEach, describe, expect, test } from "bun:test";

import { config } from "@/utils/env";

import { seedOrg } from "../helpers/db";
import {
	resetRevokeDirectoryTokenForTests,
	setRevokeDirectoryTokenForTests,
} from "../helpers/identity-mock";
import { testRequest } from "../helpers/request";

describe("POST /api/auth/logout", () => {
	afterEach(() => {
		resetRevokeDirectoryTokenForTests();
	});

	test("revokes the directory access token for the CLI client", async () => {
		const seed = await seedOrg();
		const calls: Array<{ hint?: string; clientId?: string; hasSecret: boolean }> = [];
		setRevokeDirectoryTokenForTests(async (_token, hint, client) => {
			calls.push({
				hint,
				clientId: client?.clientId,
				hasSecret: Boolean(client?.clientSecret),
			});
		});
		const res = await testRequest("/api/auth/logout", {
			method: "POST",
			token: seed.masterUser.token,
			body: {},
		});
		expect(res.status).toBe(200);
		const body = await res.json<{ revoked: boolean; directory_revoked: boolean; device_revoked: boolean }>();
		expect(body.revoked).toBe(true);
		expect(body.directory_revoked).toBe(true);
		expect(body.device_revoked).toBe(false);
		expect(JSON.stringify(body).toLowerCase()).not.toContain("test-token-");
		expect(calls).toEqual([
			{ hint: "access_token", clientId: config.ATRIUM_CLI_CLIENT_ID, hasSecret: false },
		]);
	});

	test("revokes the refresh token when provided and reports directory failure", async () => {
		const seed = await seedOrg();
		setRevokeDirectoryTokenForTests(async () => {
			throw new Error("Atrium revoke failed");
		});
		const res = await testRequest("/api/auth/logout", {
			method: "POST",
			token: seed.masterUser.token,
			body: { refresh_token: "refresh-token-fixture" },
		});
		expect(res.status).toBe(502);
		const body = await res.json<{ code: string; directory_revoked: boolean }>();
		expect(body.code).toBe("DIRECTORY_REVOKE_FAILED");
		expect(body.directory_revoked).toBe(false);
		expect(JSON.stringify(body)).not.toContain("refresh-token-fixture");
	});
});
