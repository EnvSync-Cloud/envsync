import { beforeAll, describe, expect, test } from "bun:test";

import { testRequest } from "../../helpers/request";
import { checkServiceHealth, seedE2EOrg, type E2ESeed } from "../helpers/real-auth";

let seed: E2ESeed;
let webToken = "";

beforeAll(async () => {
	await checkServiceHealth();
	seed = await seedE2EOrg();
	webToken = seed.masterUser.token;
	const enabled = await testRequest("/api/token_vault/settings", {
		method: "PUT",
		token: webToken,
		body: { enabled: true },
	});
	if (enabled.status !== 200) {
		throw new Error(`token vault enable failed status=${enabled.status}`);
	}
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
