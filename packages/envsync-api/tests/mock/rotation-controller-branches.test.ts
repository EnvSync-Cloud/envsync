/**
 * Rotation controller branches (DEV-182 / TP-8).
 *
 * Proof: `bun test "rotation list and trigger require the caller org"` in
 * packages/envsync-api/tests/mock/rotation-controller-branches.test.ts.
 * The caller's organization scopes the policy list, and another org's policy
 * is refused before any rotation runs. No dial happens in this file: the
 * rotation itself is never executed, only gated.
 */
import { beforeEach, describe, expect, test } from "bun:test";

import { testRequest } from "../helpers/request";
import { cleanupDB, getDB, seedApp, seedEnvType, seedOrg, type SeedOrgResult } from "../helpers/db";
import { MockFGAClient, resetFGA, setupUserOrgTuples } from "../helpers/fga";

const ADMIN_PASSWORD = "rotation-admin-password-9a8b";

interface OrgScenario {
	seed: SeedOrgResult;
	appId: string;
	envTypeId: string;
}

let orgA: OrgScenario;
let orgB: OrgScenario;

function policyBody(scenario: OrgScenario, variableKey: string) {
	return {
		app_id: scenario.appId,
		env_type_id: scenario.envTypeId,
		variable_key: variableKey,
		engine_type: "postgres",
		schedule_cron: "0 * * * *",
		dual_window_minutes: 60,
		enabled: true,
		connection_config: {
			host: "db.rotation.example",
			port: 5432,
			database: "app",
			admin_user: "rotadmin",
			admin_password: ADMIN_PASSWORD,
			role_template: "GRANT SELECT ON ALL TABLES IN SCHEMA public TO {{username}}",
		},
	};
}

async function seedOrgScenario(orgName: string): Promise<OrgScenario> {
	const seed = await seedOrg({ orgName });
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
	});
	const app = await seedApp(seed.org.id, { name: `${orgName} App` });
	const envType = await seedEnvType(seed.org.id, app.id, { name: "dev" });
	return { seed, appId: app.id, envTypeId: envType.id };
}

/** The FGA links that let can_edit inherit from the org down to the env type. */
function envTypeLinks(scenario: OrgScenario) {
	return [
		{ user: `app:${scenario.appId}`, relation: "app", object: `env_type:${scenario.envTypeId}` },
		{ user: `org:${scenario.seed.org.id}`, relation: "org", object: `env_type:${scenario.envTypeId}` },
		{ user: `org:${scenario.seed.org.id}`, relation: "org", object: `app:${scenario.appId}` },
	];
}

async function linkEnvType(scenario: OrgScenario): Promise<void> {
	await MockFGAClient.writeTuples(envTypeLinks(scenario));
}

async function unlinkEnvType(scenario: OrgScenario): Promise<void> {
	await MockFGAClient.deleteTuples(envTypeLinks(scenario));
}

async function createPolicy(token: string, scenario: OrgScenario, variableKey: string) {
	const res = await testRequest("/api/rotation", {
		method: "POST",
		surface: "management",
		token,
		body: policyBody(scenario, variableKey),
	});
	expect(res.status).toBe(201);
	return res.json<{ id: string; org_id: string }>();
}

beforeEach(async () => {
	await cleanupDB();
	resetFGA();
	orgA = await seedOrgScenario("Rotation Org A");
	orgB = await seedOrgScenario("Rotation Org B");
}, 30_000);

describe("rotation policy org scoping", () => {
	test("rotation list and trigger require the caller org", async () => {
		await linkEnvType(orgA);
		const policy = await createPolicy(orgA.seed.masterUser.token, orgA, "ROT_URL");

		// The owning org sees its policy.
		const listA = await testRequest("/api/rotation", { surface: "management", token: orgA.seed.masterUser.token });
		expect(listA.status).toBe(200);
		const rowsA = await listA.json<Array<{ id: string }>>();
		expect(rowsA.map(row => row.id)).toEqual([policy.id]);

		// A caller from another org sees an empty list and nothing else.
		const listB = await testRequest("/api/rotation", { surface: "management", token: orgB.seed.masterUser.token });
		expect(listB.status).toBe(200);
		expect(await listB.json()).toEqual([]);

		const detailB = await testRequest(`/api/rotation/${policy.id}`, {
			surface: "management",
			token: orgB.seed.masterUser.token,
		});
		expect(detailB.status).toBe(404);

		const versionsB = await testRequest(`/api/rotation/${policy.id}/versions`, {
			surface: "management",
			token: orgB.seed.masterUser.token,
		});
		expect(versionsB.status).toBe(404);

		const statesB = await testRequest(`/api/rotation/${policy.id}/states`, {
			surface: "management",
			token: orgB.seed.masterUser.token,
		});
		expect(statesB.status).toBe(404);

		// A trigger from the other org is refused before any rotation runs.
		const triggerB = await testRequest(`/api/rotation/${policy.id}/rotate`, {
			method: "POST",
			surface: "management",
			token: orgB.seed.masterUser.token,
		});
		expect(triggerB.status).toBe(404);

		const db = await getDB();
		const states = await db.selectFrom("rotation_state").selectAll().execute();
		expect(states.length).toBe(0);
		const versions = await db.selectFrom("secret_rotation_versions").selectAll().execute();
		expect(versions.length).toBe(0);
	});

	test("rotation create, update, delete and trigger require edit permission", async () => {
		await linkEnvType(orgA);
		const policy = await createPolicy(orgA.seed.masterUser.token, orgA, "ROT_URL");

		// Keep org membership and app management, drop the env type link so
		// can_edit no longer resolves for the caller.
		await unlinkEnvType(orgA);
		const token = orgA.seed.masterUser.token;

		const create403 = await testRequest("/api/rotation", {
			method: "POST",
			surface: "management",
			token,
			body: policyBody(orgA, "ROT_URL_2"),
		});
		expect(create403.status).toBe(403);

		const update403 = await testRequest(`/api/rotation/${policy.id}`, {
			method: "PATCH",
			surface: "management",
			token,
			body: { schedule_cron: "*/5 * * * *" },
		});
		expect(update403.status).toBe(403);

		const delete403 = await testRequest(`/api/rotation/${policy.id}`, {
			method: "DELETE",
			surface: "management",
			token,
		});
		expect(delete403.status).toBe(403);

		const trigger403 = await testRequest(`/api/rotation/${policy.id}/rotate`, {
			method: "POST",
			surface: "management",
			token,
		});
		expect(trigger403.status).toBe(403);

		// The refusals leave the policy in place.
		const stillThere = await testRequest(`/api/rotation/${policy.id}`, {
			surface: "management",
			token,
		});
		expect(stillThere.status).toBe(200);
	});
});

describe("rotation policy CRUD branches", () => {
	test("rotation create validates the body and never returns the connection password", async () => {
		await linkEnvType(orgA);
		const token = orgA.seed.masterUser.token;

		const missing = await testRequest("/api/rotation", {
			method: "POST",
			surface: "management",
			token,
			body: { app_id: orgA.appId },
		});
		expect(missing.status).toBe(400);

		const created = await testRequest("/api/rotation", {
			method: "POST",
			surface: "management",
			token,
			body: policyBody(orgA, "ROT_URL"),
		});
		expect(created.status).toBe(201);
		const body = await created.text();
		const policy = JSON.parse(body) as { id: string; org_id: string; variable_key: string; engine_type: string };
		expect(policy.org_id).toBe(orgA.seed.org.id);
		expect(policy.variable_key).toBe("ROT_URL");
		expect(policy.engine_type).toBe("postgres");
		// The stored connection config is sealed; no password in the response.
		expect(body).not.toContain(ADMIN_PASSWORD);
		expect(body).not.toContain("connection_config_encrypted");
	});

	test("rotation create accepts mongodb engine_type", async () => {
		await linkEnvType(orgA);
		const token = orgA.seed.masterUser.token;
		const created = await testRequest("/api/rotation", {
			method: "POST",
			surface: "management",
			token,
			body: {
				...policyBody(orgA, "MONGO_URL"),
				engine_type: "mongodb",
				connection_config: {
					host: "mongo.rotation.example",
					port: 27017,
					database: "app",
					auth_database: "admin",
					admin_user: "rotadmin",
					admin_password: ADMIN_PASSWORD,
				},
			},
		});
		expect(created.status).toBe(201);
		const body = await created.text();
		const policy = JSON.parse(body) as { engine_type: string; variable_key: string };
		expect(policy.engine_type).toBe("mongodb");
		expect(policy.variable_key).toBe("MONGO_URL");
		expect(body).not.toContain(ADMIN_PASSWORD);
	});

	test("rotation list filters by app, env type and enabled", async () => {
		await linkEnvType(orgA);
		await createPolicy(orgA.seed.masterUser.token, orgA, "ROT_URL");
		const token = orgA.seed.masterUser.token;

		const all = await testRequest("/api/rotation", { surface: "management", token });
		expect(all.status).toBe(200);
		expect((await all.json<unknown[]>()).length).toBe(1);

		const enabledOnly = await testRequest("/api/rotation", {
			surface: "management",
			token,
			query: { enabled: "true" },
		});
		expect((await enabledOnly.json<unknown[]>()).length).toBe(1);

		const disabledOnly = await testRequest("/api/rotation", {
			surface: "management",
			token,
			query: { enabled: "false" },
		});
		expect(await disabledOnly.json()).toEqual([]);

		const scoped = await testRequest("/api/rotation", {
			surface: "management",
			token,
			query: { app_id: orgA.appId, env_type_id: orgA.envTypeId },
		});
		expect((await scoped.json<unknown[]>()).length).toBe(1);
	});

	test("rotation update and delete are scoped to the caller org", async () => {
		await linkEnvType(orgA);
		const policy = await createPolicy(orgA.seed.masterUser.token, orgA, "ROT_URL");
		const tokenA = orgA.seed.masterUser.token;
		const tokenB = orgB.seed.masterUser.token;

		const updated = await testRequest(`/api/rotation/${policy.id}`, {
			method: "PATCH",
			surface: "management",
			token: tokenA,
			body: {
				schedule_cron: "*/15 * * * *",
				dual_window_minutes: 30,
				enabled: false,
				connection_config: {
					host: "db.rotation.example",
					port: 5432,
					database: "app",
					admin_user: "rotadmin",
					admin_password: ADMIN_PASSWORD,
				},
			},
		});
		expect(updated.status).toBe(200);
		const updatedBody = await updated.text();
		const updatedPolicy = JSON.parse(updatedBody) as {
			schedule_cron: string;
			enabled: boolean;
			dual_window_minutes: number;
		};
		expect(updatedPolicy.schedule_cron).toBe("*/15 * * * *");
		expect(updatedPolicy.enabled).toBe(false);
		expect(updatedPolicy.dual_window_minutes).toBe(30);
		// A re-sealed connection config never comes back in the clear.
		expect(updatedBody).not.toContain(ADMIN_PASSWORD);

		const updateB = await testRequest(`/api/rotation/${policy.id}`, {
			method: "PATCH",
			surface: "management",
			token: tokenB,
			body: { schedule_cron: "0 0 * * *" },
		});
		expect(updateB.status).toBe(404);

		const deleteB = await testRequest(`/api/rotation/${policy.id}`, {
			method: "DELETE",
			surface: "management",
			token: tokenB,
		});
		expect(deleteB.status).toBe(404);

		const deleted = await testRequest(`/api/rotation/${policy.id}`, {
			method: "DELETE",
			surface: "management",
			token: tokenA,
		});
		expect(deleted.status).toBe(200);

		const gone = await testRequest(`/api/rotation/${policy.id}`, {
			surface: "management",
			token: tokenA,
		});
		expect(gone.status).toBe(404);
	});

	test("rotation versions and states start empty and stay org-scoped", async () => {
		await linkEnvType(orgA);
		const policy = await createPolicy(orgA.seed.masterUser.token, orgA, "ROT_URL");
		const tokenA = orgA.seed.masterUser.token;
		const tokenB = orgB.seed.masterUser.token;

		const versions = await testRequest(`/api/rotation/${policy.id}/versions`, {
			surface: "management",
			token: tokenA,
		});
		expect(versions.status).toBe(200);
		expect(await versions.json()).toEqual([]);

		const states = await testRequest(`/api/rotation/${policy.id}/states`, {
			surface: "management",
			token: tokenA,
		});
		expect(states.status).toBe(200);
		expect(await states.json()).toEqual([]);

		const versionsB = await testRequest(`/api/rotation/${policy.id}/versions`, {
			surface: "management",
			token: tokenB,
		});
		expect(versionsB.status).toBe(404);

		const statesB = await testRequest(`/api/rotation/${policy.id}/states`, {
			surface: "management",
			token: tokenB,
		});
		expect(statesB.status).toBe(404);
	});

	test("revoke-expired reports the processed count for the caller org", async () => {
		await linkEnvType(orgA);
		await createPolicy(orgA.seed.masterUser.token, orgA, "ROT_URL");

		const res = await testRequest("/api/rotation/revoke-expired", {
			method: "POST",
			surface: "management",
			token: orgA.seed.masterUser.token,
		});
		expect(res.status).toBe(200);
		const body = await res.json<{ processed: number; results: unknown[] }>();
		expect(body.processed).toBe(0);
		expect(body.results).toEqual([]);
	});
});
