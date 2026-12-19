import { beforeEach, describe, expect, test } from "bun:test";

import { generateKeyPair } from "@/helpers/key-store";
import { testRequest } from "../helpers/request";
import { cleanupDB, getDB, seedApp, seedEnvType, seedOrg, type SeedOrgResult } from "../helpers/db";
import { MockFGAClient, resetFGA, setupUserOrgTuples } from "../helpers/fga";
import { resetVaultStore } from "../helpers/kms";

/** Sentinel planted in secret values; must never appear in a response body or an audit row. */
const SENTINEL = "DEV172-SENTINEL-7c41ab";

/** Generated once: key generation on every hook is slow under coverage instrumentation. */
const APP_KEYS = generateKeyPair();
const OTHER_APP_KEYS = generateKeyPair();

interface Scenario {
	seed: SeedOrgResult;
	appId: string;
	envTypeId: string;
}

interface OtherOrg {
	seed: SeedOrgResult;
	appId: string;
	envTypeId: string;
}

let scenario: Scenario;

async function seedScenario(): Promise<Scenario> {
	const seed = await seedOrg({ orgName: "Secret Branches Org" });
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
		have_api_access: true,
		have_billing_options: true,
		have_webhook_access: true,
	});

	const app = await seedApp(seed.org.id, {
		enableSecrets: true,
		publicKey: APP_KEYS.publicKey,
		privateKey: APP_KEYS.privateKey,
	});
	const envType = await seedEnvType(seed.org.id, app.id, { name: "secret-branches" });

	await MockFGAClient.writeTuples([
		{ user: `app:${app.id}`, relation: "app", object: `env_type:${envType.id}` },
		{ user: `org:${seed.org.id}`, relation: "org", object: `env_type:${envType.id}` },
		{ user: `org:${seed.org.id}`, relation: "org", object: `app:${app.id}` },
	]);

	return { seed, appId: app.id, envTypeId: envType.id };
}

/** A second organization holding one secret. Call from the tests that need it. */
async function seedOtherOrg(): Promise<OtherOrg> {
	const seed = await seedOrg({ orgName: "Other Org" });
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
		have_api_access: true,
		have_billing_options: true,
		have_webhook_access: true,
	});
	const otherApp = await seedApp(seed.org.id, {
		enableSecrets: true,
		publicKey: OTHER_APP_KEYS.publicKey,
		privateKey: OTHER_APP_KEYS.privateKey,
	});
	const otherEnvType = await seedEnvType(seed.org.id, otherApp.id, { name: "other-org-env" });
	await MockFGAClient.writeTuples([
		{ user: `app:${otherApp.id}`, relation: "app", object: `env_type:${otherEnvType.id}` },
		{ user: `org:${seed.org.id}`, relation: "org", object: `env_type:${otherEnvType.id}` },
		{ user: `org:${seed.org.id}`, relation: "org", object: `app:${otherApp.id}` },
	]);

	const created = await testRequest("/api/secret/single", {
		method: "PUT",
		token: seed.masterUser.token,
		body: {
			key: "OTHER_ORG_SECRET",
			value: SENTINEL,
			app_id: otherApp.id,
			env_type_id: otherEnvType.id,
		},
	});
	expect(created.status).toBe(201);

	return { seed, appId: otherApp.id, envTypeId: otherEnvType.id };
}

async function auditText(orgId: string): Promise<string> {
	const db = await getDB();
	const rows = await db.selectFrom("audit_log").selectAll().where("org_id", "=", orgId).execute();
	return JSON.stringify(rows);
}

function expectNoSentinel(...values: unknown[]): void {
	for (const value of values) {
		expect(String(value)).not.toContain(SENTINEL);
	}
}

async function createSecret(
	token: string,
	appId: string,
	envTypeId: string,
	key: string,
	value: string,
): Promise<number> {
	const res = await testRequest("/api/secret/single", {
		method: "PUT",
		token,
		body: { key, value, app_id: appId, env_type_id: envTypeId },
	});
	return res.status;
}

async function listKeys(token: string, appId: string, envTypeId: string): Promise<string[]> {
	const res = await testRequest("/api/secret", {
		method: "POST",
		token,
		body: { app_id: appId, env_type_id: envTypeId },
	});
	expect(res.status).toBe(200);
	const rows = await res.json<Array<{ key: string }>>();
	return rows.map(row => row.key).sort();
}

beforeEach(async () => {
	await cleanupDB();
	resetFGA();
	resetVaultStore();
	scenario = await seedScenario();
}, 30_000);

describe("secret create branches", () => {
	test("secret create rejects an empty name", async () => {
		const res = await testRequest("/api/secret/single", {
			method: "PUT",
			token: scenario.seed.masterUser.token,
			body: {
				key: "",
				value: SENTINEL,
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
			},
		});
		expect(res.status).toBe(400);

		const body = await res.text();
		expectNoSentinel(body);
		expectNoSentinel(await auditText(scenario.seed.org.id));
	});

	test("secret create of an unknown app returns 404", async () => {
		const res = await testRequest("/api/secret/single", {
			method: "PUT",
			token: scenario.seed.masterUser.token,
			body: {
				key: "LOST_SECRET",
				value: "value-1",
				app_id: "00000000-0000-4000-8000-000000000000",
				env_type_id: scenario.envTypeId,
			},
		});
		expect(res.status).toBe(404);
	});

	test("secret create refuses an app from another org", async () => {
		const other = await seedOtherOrg();
		const res = await testRequest("/api/secret/single", {
			method: "PUT",
			token: scenario.seed.masterUser.token,
			body: {
				key: "CROSS_SECRET",
				value: "value-1",
				app_id: other.appId,
				env_type_id: other.envTypeId,
			},
		});
		expect(res.status).toBe(403);
	});

	test("secret create refuses an app with secrets disabled", async () => {
		const keyPair = generateKeyPair();
		const plainApp = await seedApp(scenario.seed.org.id, {
			enableSecrets: false,
			publicKey: keyPair.publicKey,
			privateKey: keyPair.privateKey,
		});
		const plainEnvType = await seedEnvType(scenario.seed.org.id, plainApp.id, {
			name: "no-secrets",
		});
		await MockFGAClient.writeTuples([
			{ user: `app:${plainApp.id}`, relation: "app", object: `env_type:${plainEnvType.id}` },
			{ user: `org:${scenario.seed.org.id}`, relation: "org", object: `env_type:${plainEnvType.id}` },
			{ user: `org:${scenario.seed.org.id}`, relation: "org", object: `app:${plainApp.id}` },
		]);

		const res = await testRequest("/api/secret/single", {
			method: "PUT",
			token: scenario.seed.masterUser.token,
			body: {
				key: "NO_SECRET",
				value: "value-1",
				app_id: plainApp.id,
				env_type_id: plainEnvType.id,
			},
		});
		expect(res.status).toBe(403);
	});
});

describe("secret update branches", () => {
	test("secret update of a missing id returns 404", async () => {
		const res = await testRequest("/api/secret/i/MISSING_SECRET", {
			method: "PATCH",
			token: scenario.seed.masterUser.token,
			body: {
				value: SENTINEL,
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
			},
		});
		expect(res.status).toBe(404);

		const body = await res.text();
		expectNoSentinel(body);
		expectNoSentinel(await auditText(scenario.seed.org.id));
	});
});

describe("secret read branches", () => {
	test("secret read of another org returns 404", async () => {
		const other = await seedOtherOrg();
		// OTHER_ORG_SECRET exists only in the other organization. A read scoped to
		// this org must return 404 and must not leak the other org's value.
		const res = await testRequest("/api/secret/i/OTHER_ORG_SECRET", {
			method: "POST",
			token: scenario.seed.masterUser.token,
			body: { app_id: scenario.appId, env_type_id: scenario.envTypeId },
		});
		expect(res.status).toBe(404);

		const body = await res.text();
		expectNoSentinel(body);
		expectNoSentinel(await auditText(scenario.seed.org.id));
		expectNoSentinel(await auditText(other.seed.org.id));
	});

	test("secret read resolves the app and environment scope from the request body (regression)", async () => {
		// Regression: getSecret read app_id and env_type_id from path params the
		// /i/:key route never provides, so every single-secret read returned 400.
		expect(await createSecret(scenario.seed.masterUser.token, scenario.appId, scenario.envTypeId, "READ_ME", "read-value")).toBe(201);

		const res = await testRequest("/api/secret/i/READ_ME", {
			method: "POST",
			token: scenario.seed.masterUser.token,
			body: { app_id: scenario.appId, env_type_id: scenario.envTypeId },
		});
		expect(res.status).toBe(200);

		const body = await res.json<{ key: string; value: string }>();
		expect(body.key).toBe("READ_ME");
		expect(body.value.startsWith("RSA:") || body.value.startsWith("HYB:")).toBe(true);
	});

	test("secret read refuses an app from another org", async () => {
		// Even with a view grant on the other org's environment, the app bound to
		// the request must belong to the caller org.
		const other = await seedOtherOrg();
		await MockFGAClient.writeTuples([
			{
				user: `user:${scenario.seed.masterUser.id}`,
				relation: "viewer",
				object: `env_type:${other.envTypeId}`,
			},
		]);

		const res = await testRequest("/api/secret/i/OTHER_ORG_SECRET", {
			method: "POST",
			token: scenario.seed.masterUser.token,
			body: { app_id: other.appId, env_type_id: other.envTypeId },
		});
		expect(res.status).toBe(403);
	});
});

describe("secret delete branches", () => {
	test("secret delete without a key returns 400", async () => {
		const res = await testRequest("/api/secret", {
			method: "DELETE",
			token: scenario.seed.masterUser.token,
			body: { app_id: scenario.appId, env_type_id: scenario.envTypeId },
		});
		expect(res.status).toBe(400);
	});
});

describe("secret batch branches", () => {
	test("secret batch create writes the secrets", async () => {
		const res = await testRequest("/api/secret/batch", {
			method: "PUT",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				envs: [
					{ key: "BATCH_ONE", value: "one" },
					{ key: "BATCH_TWO", value: "two" },
				],
			},
		});
		expect(res.status).toBe(201);
		expect(await listKeys(scenario.seed.masterUser.token, scenario.appId, scenario.envTypeId)).toEqual([
			"BATCH_ONE",
			"BATCH_TWO",
		]);
	});

	test("secret batch create rejects keys that already exist", async () => {
		expect(await createSecret(scenario.seed.masterUser.token, scenario.appId, scenario.envTypeId, "DUP_KEY", SENTINEL)).toBe(201);

		const res = await testRequest("/api/secret/batch", {
			method: "PUT",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				envs: [{ key: "DUP_KEY", value: "second" }],
			},
		});
		expect(res.status).toBe(400);

		const body = await res.text();
		expectNoSentinel(body);
		expectNoSentinel(await auditText(scenario.seed.org.id));
	});

	test("secret batch update rejects unknown keys", async () => {
		const res = await testRequest("/api/secret/batch", {
			method: "PATCH",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				envs: [{ key: "NEVER_CREATED", value: "value" }],
			},
		});
		expect(res.status).toBe(400);
	});

	test("secret batch update and delete round trip", async () => {
		await testRequest("/api/secret/batch", {
			method: "PUT",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				envs: [
					{ key: "ROUND_ONE", value: "one" },
					{ key: "ROUND_TWO", value: "two" },
				],
			},
		});

		const updated = await testRequest("/api/secret/batch", {
			method: "PATCH",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				envs: [{ key: "ROUND_ONE", value: "one-updated" }],
			},
		});
		expect(updated.status).toBe(200);

		const deleted = await testRequest("/api/secret/batch", {
			method: "DELETE",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				keys: ["ROUND_ONE", "ROUND_TWO"],
			},
		});
		expect(deleted.status).toBe(200);
		expect(await listKeys(scenario.seed.masterUser.token, scenario.appId, scenario.envTypeId)).toEqual([]);
	});

	test("secret batch delete rejects unknown keys", async () => {
		const res = await testRequest("/api/secret/batch", {
			method: "DELETE",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				keys: ["NEVER_CREATED"],
			},
		});
		expect(res.status).toBe(400);
	});
});

describe("secret list branches", () => {
	test("secret list refuses a reader from another org", async () => {
		const other = await seedOtherOrg();
		const res = await testRequest("/api/secret", {
			method: "POST",
			token: other.seed.masterUser.token,
			body: { app_id: scenario.appId, env_type_id: scenario.envTypeId },
		});
		expect(res.status).toBe(403);
	});
});

async function seedHistory(): Promise<{ pitIds: string[]; createdAt: string[] }> {
	const token = scenario.seed.masterUser.token;
	expect(await createSecret(token, scenario.appId, scenario.envTypeId, "A", "a1")).toBe(201);
	await Bun.sleep(50);
	expect(await createSecret(token, scenario.appId, scenario.envTypeId, "B", "b1")).toBe(201);
	await Bun.sleep(50);
	const patched = await testRequest("/api/secret/i/A", {
		method: "PATCH",
		token,
		body: { value: "a2", app_id: scenario.appId, env_type_id: scenario.envTypeId },
	});
	expect(patched.status).toBe(200);

	const historyRes = await testRequest("/api/secret/history", {
		method: "POST",
		token,
		body: {
			app_id: scenario.appId,
			env_type_id: scenario.envTypeId,
			page: 1,
			per_page: 20,
		},
	});
	expect(historyRes.status).toBe(200);
	const history = await historyRes.json<{ pits: Array<{ id: string; created_at: string }> }>();
	const pits = [...history.pits].reverse();
	return {
		pitIds: pits.map(pit => pit.id),
		createdAt: pits.map(pit => pit.created_at),
	};
}

describe("secret point-in-time branches", () => {
	test("secret point-in-time and timestamp reads return the state", async () => {
		const { pitIds, createdAt } = await seedHistory();
		const token = scenario.seed.masterUser.token;

		const pitRes = await testRequest("/api/secret/pit", {
			method: "POST",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				pit_id: pitIds[0],
			},
		});
		expect(pitRes.status).toBe(200);
		const pitRows = await pitRes.json<Array<{ key: string }>>();
		// The first change created A; B arrived with the second change.
		expect(pitRows.map(row => row.key).sort()).toEqual(["A"]);

		const pit2Res = await testRequest("/api/secret/pit", {
			method: "POST",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				pit_id: pitIds[1],
			},
		});
		expect(pit2Res.status).toBe(200);
		const pit2Rows = await pit2Res.json<Array<{ key: string }>>();
		expect(pit2Rows.map(row => row.key).sort()).toEqual(["A", "B"]);

		const timestampRes = await testRequest("/api/secret/timestamp", {
			method: "POST",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				timestamp: new Date(Date.parse(createdAt[1]) + 5).toISOString(),
			},
		});
		expect(timestampRes.status).toBe(200);
		const timestampRows = await timestampRes.json<Array<{ key: string }>>();
		expect(timestampRows.map(row => row.key).sort()).toEqual(["A", "B"]);
	});

	test("secret diff compares two pits", async () => {
		const { pitIds } = await seedHistory();
		const res = await testRequest("/api/secret/diff", {
			method: "POST",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				from_pit_id: pitIds[0],
				to_pit_id: pitIds[2],
			},
		});
		expect(res.status).toBe(200);
		const body = await res.json<{ added: unknown[]; modified: unknown[]; deleted: unknown[] }>();
		expect(Array.isArray(body.added)).toBe(true);
		expect(body.added.length + body.modified.length + body.deleted.length).toBeGreaterThan(0);
	});

	test("secret diff range rejects an inverted range", async () => {
		const { createdAt } = await seedHistory();
		const res = await testRequest("/api/secret/diff/timestamp-range", {
			method: "POST",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				from_timestamp: createdAt[2],
				to_timestamp: createdAt[0],
			},
		});
		expect(res.status).toBe(400);
	});

	test("secret timeline lists the changes for one key", async () => {
		await seedHistory();
		const res = await testRequest("/api/secret/timeline/A", {
			method: "POST",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				key: "A",
				limit: 10,
			},
		});
		expect(res.status).toBe(200);
	});
});

describe("secret rollback branches", () => {
	test("secret rollback to a pit restores earlier state", async () => {
		const { pitIds } = await seedHistory();
		const token = scenario.seed.masterUser.token;

		// State at pit 1 is { A: a1 }. Current state is { A: a2, B: b1 }.
		const rolled = await testRequest("/api/secret/rollback/pit", {
			method: "POST",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				pit_id: pitIds[0],
				rollback_message: "restore pit 1",
			},
		});
		expect(rolled.status).toBe(200);
		const rolledBody = await rolled.json<{ operations_performed: number }>();
		// A is updated to its pit-1 value and B is deleted.
		expect(rolledBody.operations_performed).toBe(2);

		// Rolling forward to pit 2 recreates B.
		const forward = await testRequest("/api/secret/rollback/pit", {
			method: "POST",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				pit_id: pitIds[1],
			},
		});
		expect(forward.status).toBe(200);
		const forwardBody = await forward.json<{ operations_performed: number }>();
		// A already holds its pit-1 and pit-2 value, so only B is recreated.
		expect(forwardBody.operations_performed).toBe(1);
		expect(await listKeys(token, scenario.appId, scenario.envTypeId)).toEqual(["A", "B"]);
	});

	test("secret rollback to a timestamp restores earlier state", async () => {
		const { createdAt } = await seedHistory();
		const token = scenario.seed.masterUser.token;

		const res = await testRequest("/api/secret/rollback/timestamp", {
			method: "POST",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				timestamp: new Date(Date.parse(createdAt[0]) + 5).toISOString(),
			},
		});
		expect(res.status).toBe(200);
		const body = await res.json<{ operations_performed: number }>();
		expect(body.operations_performed).toBe(2);
		expect(await listKeys(token, scenario.appId, scenario.envTypeId)).toEqual(["A"]);
	});

	test("secret variable rollback to a pit restores one key", async () => {
		const { pitIds } = await seedHistory();

		const res = await testRequest("/api/secret/rollback/variable/A/pit", {
			method: "POST",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				pit_id: pitIds[0],
				rollback_message: "restore A",
			},
		});
		expect(res.status).toBe(200);
		const body = await res.json<{ message: string }>();
		expect(body.message).toContain("rollback completed successfully");
		// Only A is rolled back; B keeps its current value.
		expect(await listKeys(scenario.seed.masterUser.token, scenario.appId, scenario.envTypeId)).toEqual(["A", "B"]);
	});

	test("secret variable rollback to a timestamp restores one key", async () => {
		const { createdAt } = await seedHistory();

		const res = await testRequest("/api/secret/rollback/variable/A/timestamp", {
			method: "POST",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				timestamp: new Date(Date.parse(createdAt[0]) + 5).toISOString(),
			},
		});
		expect(res.status).toBe(200);
		const body = await res.json<{ message: string }>();
		expect(body.message).toContain("rollback completed successfully");
	});
});
