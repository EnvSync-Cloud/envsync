import { afterEach, beforeAll, describe, expect, test } from "bun:test";

import { testRequest } from "../helpers/request";
import { cleanupDB, seedApp, seedEnvType, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { MockFGAClient, resetFGA, setupUserOrgTuples } from "../helpers/fga";
import { MockKMSClient, resetVaultStore } from "../helpers/kms";

let seed: SeedOrgResult;
let viewerToken: string;

beforeAll(async () => {
	seed = await seedOrg();
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
		have_api_access: true,
		have_billing_options: true,
		have_webhook_access: true,
	});

	// Create a viewer user without can_manage_apps permission
	const viewer = await seedUser(seed.org.id, seed.roles.viewer.id);
	viewerToken = viewer.token;
	setupUserOrgTuples(viewer.id, seed.org.id, {
		can_view: true,
	});
});

afterEach(() => {
	resetVaultStore();
});

describe("GET /api/app", () => {
	test("returns empty array when no apps exist", async () => {
		const res = await testRequest("/api/app", {
			token: seed.masterUser.token,
		});
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body).toEqual([]);
	});
});

describe("GET /api/app with projects that hold no keys", () => {
	test("lists many empty projects without a vault call for each environment", async () => {
		const big = await seedOrg();
		setupUserOrgTuples(big.masterUser.id, big.org.id, { is_master: true, is_admin: true, can_view: true });
		for (let index = 0; index < 40; index += 1) {
			const app = await seedApp(big.org.id);
			await MockFGAClient.writeTuples([{ user: `org:${big.org.id}`, relation: "org", object: `app:${app.id}` }]);
			for (const name of ["development", "staging", "production"]) {
				await seedEnvType(big.org.id, app.id, { name });
			}
		}

		const original = MockKMSClient.vaultList;
		let calls = 0;
		MockKMSClient.vaultList = (async () => {
			calls += 1;
			throw new Error("8 RESOURCE_EXHAUSTED: rate limit exceeded");
		}) as typeof original;
		try {
			const res = await testRequest("/api/app", { token: big.masterUser.token });
			expect(calls).toBe(0);
			expect(res.status).toBe(200);
			const apps = await res.json<Array<{ envCount: number; secretCount: number }>>();
			expect(apps).toHaveLength(40);
			expect(apps.every(app => app.envCount === 0 && app.secretCount === 0)).toBe(true);
		} finally {
			MockKMSClient.vaultList = original;
		}
	});

	test("still counts the keys of a project that has some", async () => {
		const app = await testRequest("/api/app", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "Counted App", description: "Test" },
		}).then(res => res.json<{ id: string }>());
		const envType = await seedEnvType(seed.org.id, app.id, { name: "counted" });
		await MockFGAClient.writeTuples([
			{ user: `app:${app.id}`, relation: "app", object: `env_type:${envType.id}` },
		]);
		const created = await testRequest("/api/env/single", {
			method: "PUT",
			token: seed.masterUser.token,
			body: { key: "COUNTED", value: "1", app_id: app.id, env_type_id: envType.id },
		});
		expect(created.status).toBe(201);

		const apps = await testRequest("/api/app", { token: seed.masterUser.token }).then(res =>
			res.json<Array<{ id: string; envCount: number; secretCount: number }>>(),
		);
		expect(apps.find(row => row.id === app.id)).toMatchObject({ envCount: 1, secretCount: 0 });
	});
});

describe("POST /api/app/", () => {
	test("creates an app with valid data", async () => {
		const res = await testRequest("/api/app", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "Test App", description: "A test application" },
		});
		expect(res.status).toBe(201);

		const body = await res.json<{ id: string; name: string; org_id: string }>();
		expect(body.id).toBeDefined();
		expect(body.name).toBe("Test App");
		expect(body.org_id).toBe(seed.org.id);
	});

	test("returns 400 when name is missing", async () => {
		const res = await testRequest("/api/app", {
			method: "POST",
			token: seed.masterUser.token,
			body: { description: "No name" },
		});
		// Zod validation will reject missing name
		expect(res.status).toBe(400);
	});

	test("returns 400 when description is missing", async () => {
		const res = await testRequest("/api/app", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "No Description App" },
		});
		expect(res.status).toBe(400);
	});

	test("returns 400 when description is empty", async () => {
		const res = await testRequest("/api/app", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "Empty Description App", description: "" },
		});
		expect(res.status).toBe(400);
	});

	test("returns 403 for user without can_manage_apps", async () => {
		const res = await testRequest("/api/app", {
			method: "POST",
			token: viewerToken,
			body: { name: "Forbidden App", description: "Should fail" },
		});
		expect(res.status).toBe(403);
	});
});

describe("GET /api/app/:id", () => {
	test("returns app details with env counts", async () => {
		// Create app first
		const createRes = await testRequest("/api/app", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "Detail App", description: "Test" },
		});
		const { id } = await createRes.json<{ id: string }>();

		const res = await testRequest(`/api/app/${id}`, {
			token: seed.masterUser.token,
		});
		expect(res.status).toBe(200);

		const body = await res.json<{
			id: string;
			name: string;
			env_types: any[];
			envCount: number;
			secretCount: number;
		}>();
		expect(body.id).toBe(id);
		expect(body.name).toBe("Detail App");
		expect(body.env_types).toBeArray();
		expect(body.envCount).toBe(0);
		expect(body.secretCount).toBe(0);
	});
});

describe("PATCH /api/app/:id", () => {
	test("updates app name", async () => {
		const createRes = await testRequest("/api/app", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "Before Update", description: "Test" },
		});
		const { id } = await createRes.json<{ id: string }>();

		const res = await testRequest(`/api/app/${id}`, {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { name: "After Update" },
		});
		expect(res.status).toBe(200);

		const body = await res.json<{ message: string }>();
		expect(body.message).toBe("App updated successfully");

		// Verify the update
		const getRes = await testRequest(`/api/app/${id}`, {
			token: seed.masterUser.token,
		});
		const app = await getRes.json<{ name: string }>();
		expect(app.name).toBe("After Update");
	});

	test("returns 403 for viewer", async () => {
		const createRes = await testRequest("/api/app", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "No Update", description: "Test" },
		});
		const { id } = await createRes.json<{ id: string }>();

		const res = await testRequest(`/api/app/${id}`, {
			method: "PATCH",
			token: viewerToken,
			body: { name: "Should Fail" },
		});
		expect(res.status).toBe(403);
	});
});

describe("DELETE /api/app/:id", () => {
	test("deletes an app", async () => {
		const createRes = await testRequest("/api/app", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "To Delete", description: "Test" },
		});
		const { id } = await createRes.json<{ id: string }>();

		const res = await testRequest(`/api/app/${id}`, {
			method: "DELETE",
			token: seed.masterUser.token,
		});
		expect(res.status).toBe(200);

		const body = await res.json<{ message: string }>();
		expect(body.message).toBe("App deleted successfully");

		// Verify it's gone
		const getRes = await testRequest(`/api/app/${id}`, {
			token: seed.masterUser.token,
		});
		expect(getRes.status).toBe(404); // orNotFound throws NotFoundError
	});

	test("returns 403 for viewer", async () => {
		const createRes = await testRequest("/api/app", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "No Delete", description: "Test" },
		});
		const { id } = await createRes.json<{ id: string }>();

		const res = await testRequest(`/api/app/${id}`, {
			method: "DELETE",
			token: viewerToken,
		});
		expect(res.status).toBe(403);
	});
});
