import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { testRequest } from "../../helpers/request";
import { checkServiceHealth, seedE2EOrg, type E2ESeed } from "../helpers/real-auth";

let seed: E2ESeed;
let webToken = "";
let previousTokenVault: string | undefined;

beforeAll(async () => {
	// Same process gate the mock Access Groups suite turns on. Unset stays off
	// in CI, so PUT /settings returns TOKEN_VAULT_DISABLED (403) before org enable.
	previousTokenVault = process.env.TOKEN_VAULT;
	process.env.TOKEN_VAULT = "on";
	await checkServiceHealth();
	seed = await seedE2EOrg();
	webToken = seed.masterUser.token;
	const enabled = await testRequest("/api/token_vault/settings", {
		method: "PUT",
		token: webToken,
		body: { enabled: true },
	});
	if (enabled.status !== 200) {
		const body = await enabled.json<{ code?: string }>();
		throw new Error(`token vault enable failed status=${enabled.status} code=${body.code ?? ""}`);
	}
});

afterAll(() => {
	if (previousTokenVault === undefined) delete process.env.TOKEN_VAULT;
	else process.env.TOKEN_VAULT = previousTokenVault;
});

describe("access groups dashboard aliases e2e", () => {
	test("creates a group without requiring a token_vault scope on the dashboard alias", async () => {
		const name = `E2E Research Group ${Date.now()}`;
		const created = await testRequest("/api/machine_vault/access-groups", {
			method: "POST",
			token: webToken,
			body: { name, step_up_required: false },
		});
		expect(created.status).toBe(201);
		const createdBody = await created.json<{ name: string; app_id: string | null }>();
		expect(createdBody.name).toBe(name);
		expect(createdBody.app_id).toBeNull();

		const listed = await testRequest("/api/machine_vault/access-groups", { token: webToken });
		expect(listed.status).toBe(200);
		const listedBody = await listed.json<{ access_groups: Array<{ name: string }> }>();
		expect(listedBody.access_groups.some((group) => group.name === name)).toBe(true);

		const deleted = await testRequest(`/api/machine_vault/access-groups/${encodeURIComponent(name)}`, {
			method: "DELETE",
			token: webToken,
		});
		expect(deleted.status).toBe(200);
	});
});
