import { beforeEach, describe, expect, test } from "bun:test";

import { generateKeyPair } from "@/helpers/key-store";
import { invalidateCache } from "@/helpers/cache";
import { CacheKeys } from "@/helpers/cache-keys";
import { testRequest } from "../helpers/request";
import { cleanupDB, getDB, seedApp, seedEnvType, seedOrg, type SeedOrgResult } from "../helpers/db";
import { MockFGAClient, resetFGA, setupUserOrgTuples } from "../helpers/fga";
import { resetVaultStore } from "../helpers/kms";

/** Sentinel planted in variable values; must never appear in a response body or an audit row. */
const SENTINEL = "DEV172-SENTINEL-2b8e55";

/** Generated once: key generation on every hook is slow under coverage instrumentation. */
const APP_KEYS = generateKeyPair();

interface Scenario {
	seed: SeedOrgResult;
	appId: string;
	appName: string;
	envTypeId: string;
}

let scenario: Scenario;

async function seedScenario(): Promise<Scenario> {
	const seed = await seedOrg({ orgName: "Env Branches Org" });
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
	const envType = await seedEnvType(seed.org.id, app.id, { name: "env-branches" });

	await MockFGAClient.writeTuples([
		{ user: `app:${app.id}`, relation: "app", object: `env_type:${envType.id}` },
		{ user: `org:${seed.org.id}`, relation: "org", object: `env_type:${envType.id}` },
		{ user: `org:${seed.org.id}`, relation: "org", object: `app:${app.id}` },
	]);

	return { seed, appId: app.id, appName: app.name, envTypeId: envType.id };
}

/** A second organization. Call from the tests that need it. */
async function seedOtherOrg(): Promise<SeedOrgResult> {
	const otherSeed = await seedOrg({ orgName: "Other Org" });
	setupUserOrgTuples(otherSeed.masterUser.id, otherSeed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
		have_api_access: true,
		have_billing_options: true,
		have_webhook_access: true,
	});
	return otherSeed;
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

async function createEnv(
	token: string,
	appId: string,
	envTypeId: string,
	key: string,
	value: string,
): Promise<number> {
	const res = await testRequest("/api/env/single", {
		method: "PUT",
		token,
		body: { key, value, app_id: appId, env_type_id: envTypeId },
	});
	return res.status;
}

async function readEnv(
	token: string,
	appId: string,
	envTypeId: string,
	key: string,
): Promise<{ status: number; value?: string }> {
	const res = await testRequest(`/api/env/i/${key}`, {
		method: "POST",
		token,
		body: { app_id: appId, env_type_id: envTypeId },
	});
	if (res.status !== 200) return { status: res.status };
	const body = await res.json<{ key: string; value: string }>();
	return { status: res.status, value: body?.value };
}

async function listKeys(token: string, appId: string, envTypeId: string): Promise<string[]> {
	const res = await testRequest("/api/env", {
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

describe("env create branches", () => {
	test("env create rejects a duplicate name", async () => {
		expect(await createEnv(scenario.seed.masterUser.token, scenario.appId, scenario.envTypeId, "DUP_ENV", SENTINEL)).toBe(201);

		const res = await testRequest("/api/env/single", {
			method: "PUT",
			token: scenario.seed.masterUser.token,
			body: {
				key: "DUP_ENV",
				value: "second-value",
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
			},
		});
		expect(res.status).toBe(400);

		const body = await res.text();
		expectNoSentinel(body);
		expectNoSentinel(await auditText(scenario.seed.org.id));
	});

	test("env create rejects an empty key", async () => {
		const res = await testRequest("/api/env/single", {
			method: "PUT",
			token: scenario.seed.masterUser.token,
			body: { key: "", value: "value", app_id: scenario.appId, env_type_id: scenario.envTypeId },
		});
		expect(res.status).toBe(400);
	});
});

describe("env delete branches", () => {
	test("env delete of a protected environment is refused", async () => {
		const token = scenario.seed.masterUser.token;
		expect(await createEnv(token, scenario.appId, scenario.envTypeId, "PROTECTED_KEY", SENTINEL)).toBe(201);

		// The variable exists before the environment becomes protected.
		const db = await getDB();
		await db
			.updateTable("env_type")
			.set({ is_protected: true, updated_at: new Date() })
			.where("id", "=", scenario.envTypeId)
			.where("org_id", "=", scenario.seed.org.id)
			.execute();
		await invalidateCache(CacheKeys.envType(scenario.envTypeId), CacheKeys.envTypesByOrg(scenario.seed.org.id));

		const res = await testRequest("/api/env", {
			method: "DELETE",
			token,
			body: {
				key: "PROTECTED_KEY",
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
			},
		});
		expect(res.status).toBe(409);

		const text = await res.text();
		const body = JSON.parse(text) as { error: string; code?: string };
		expect(body.code).toBe("PROTECTED_ENV_REQUIRES_CHANGE_REQUEST");
		expectNoSentinel(text);
		expectNoSentinel(await auditText(scenario.seed.org.id));

		// The refusal leaves the variable in place.
		const stillThere = await readEnv(token, scenario.appId, scenario.envTypeId, "PROTECTED_KEY");
		expect(stillThere.status).toBe(200);
	});

	test("env delete of a missing key returns 404", async () => {
		const res = await testRequest("/api/env", {
			method: "DELETE",
			token: scenario.seed.masterUser.token,
			body: {
				key: "NEVER_CREATED",
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
			},
		});
		expect(res.status).toBe(404);
	});
});

describe("env update branches", () => {
	test("env update of a missing key returns 404", async () => {
		const res = await testRequest("/api/env/i/NEVER_CREATED", {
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

describe("env read branches", () => {
	test("env list and single read return the variables", async () => {
		const token = scenario.seed.masterUser.token;
		expect(await createEnv(token, scenario.appId, scenario.envTypeId, "READ_KEY", "read-value")).toBe(201);

		const single = await readEnv(token, scenario.appId, scenario.envTypeId, "READ_KEY");
		expect(single.status).toBe(200);
		expect(single.value).toBe("read-value");
		expect(await listKeys(token, scenario.appId, scenario.envTypeId)).toEqual(["READ_KEY"]);
	});

	test("env list refuses a reader from another org", async () => {
		const other = await seedOtherOrg();
		const res = await testRequest("/api/env", {
			method: "POST",
			token: other.masterUser.token,
			body: { app_id: scenario.appId, env_type_id: scenario.envTypeId },
		});
		expect(res.status).toBe(403);
	});
});

describe("env batch branches", () => {
	test("env batch create update and delete round trip", async () => {
		const token = scenario.seed.masterUser.token;

		const created = await testRequest("/api/env/batch", {
			method: "PUT",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				envs: [
					{ key: "BATCH_A", value: "a1" },
					{ key: "BATCH_B", value: "b1" },
				],
			},
		});
		expect(created.status).toBe(201);

		const updated = await testRequest("/api/env/batch", {
			method: "PATCH",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				envs: [{ key: "BATCH_A", value: "a2" }],
			},
		});
		expect(updated.status).toBe(200);
		expect((await readEnv(token, scenario.appId, scenario.envTypeId, "BATCH_A")).value).toBe("a2");

		const deleted = await testRequest("/api/env/batch", {
			method: "DELETE",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				keys: ["BATCH_A", "BATCH_B"],
			},
		});
		expect(deleted.status).toBe(200);
		expect(await listKeys(token, scenario.appId, scenario.envTypeId)).toEqual([]);
	});

	test("env batch delete tolerates unknown keys (regression)", async () => {
		// Regression: a missing key left `undefined` in the deleted-rows filter, so
		// the handler crashed with a 500 instead of deleting the keys that exist.
		const token = scenario.seed.masterUser.token;
		expect(await createEnv(token, scenario.appId, scenario.envTypeId, "KNOWN_KEY", "known-value")).toBe(201);

		const res = await testRequest("/api/env/batch", {
			method: "DELETE",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				keys: ["KNOWN_KEY", "NEVER_CREATED"],
			},
		});
		expect(res.status).toBe(200);
		expect(await listKeys(token, scenario.appId, scenario.envTypeId)).toEqual([]);
	});
});

describe("env export branches", () => {
	test("export returns the environment for the resolved scope", async () => {
		const token = scenario.seed.masterUser.token;
		expect(await createEnv(token, scenario.appId, scenario.envTypeId, "PLAIN_ENV", "plain-value")).toBe(201);

		const res = await testRequest("/api/env/export", {
			method: "POST",
			token,
			body: {
				app_name: scenario.appName,
				env_type_name: "env-branches",
				enable_secrets: "false",
			},
		});
		expect(res.status).toBe(200);

		const body = await res.json<{
			resolved_app_id: string;
			resolved_env_type_id: string;
			resolved_env_type_name: string;
			secrets_enabled: boolean;
			managed_secrets: boolean;
			environment: Record<string, string>;
		}>();
		expect(body.resolved_app_id).toBe(scenario.appId);
		expect(body.resolved_env_type_id).toBe(scenario.envTypeId);
		expect(body.resolved_env_type_name).toBe("env-branches");
		expect(body.secrets_enabled).toBe(false);
		expect(body.managed_secrets).toBe(false);
		expect(body.environment.PLAIN_ENV).toBe("plain-value");
	});

	test("export of self-managed secrets requires a private key", async () => {
		const token = scenario.seed.masterUser.token;
		await testRequest("/api/secret/single", {
			method: "PUT",
			token,
			body: {
				key: "SELF_MANAGED",
				value: "secret-value",
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
			},
		});

		const res = await testRequest("/api/env/export", {
			method: "POST",
			token,
			body: { app_id: scenario.appId, env_type_id: scenario.envTypeId },
		});
		expect(res.status).toBe(400);
		const body = await res.json<{ code?: string }>();
		expect(body.code).toBe("PRIVATE_KEY_REQUIRED");
	});

	test("export with a mismatched environment name is refused", async () => {
		const res = await testRequest("/api/env/export", {
			method: "POST",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type: "env-branches",
				env_type_name: "something-else",
			},
		});
		expect(res.status).toBe(400);
	});
});

async function seedHistory(): Promise<{ pitIds: string[]; createdAt: string[] }> {
	const token = scenario.seed.masterUser.token;
	expect(await createEnv(token, scenario.appId, scenario.envTypeId, "A", "a1")).toBe(201);
	await Bun.sleep(50);
	expect(await createEnv(token, scenario.appId, scenario.envTypeId, "B", "b1")).toBe(201);
	await Bun.sleep(50);
	const patched = await testRequest("/api/env/i/A", {
		method: "PATCH",
		token,
		body: { value: "a2", app_id: scenario.appId, env_type_id: scenario.envTypeId },
	});
	expect(patched.status).toBe(200);

	const historyRes = await testRequest("/api/env/history", {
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

describe("env point-in-time branches", () => {
	test("env history lists the changes", async () => {
		const { pitIds } = await seedHistory();
		const res = await testRequest("/api/env/history", {
			method: "POST",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				page: 1,
				per_page: 20,
			},
		});
		expect(res.status).toBe(200);
		const body = await res.json<{ pits: Array<{ id: string }> }>();
		expect(body.pits.map(pit => pit.id)).toEqual([...pitIds].reverse());
	});

	test("env history rejects an inverted range", async () => {
		const { createdAt } = await seedHistory();
		const res = await testRequest("/api/env/history", {
			method: "POST",
			token: scenario.seed.masterUser.token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				page: 1,
				per_page: 20,
				from_created_at: createdAt[2],
				to_created_at: createdAt[0],
			},
		});
		expect(res.status).toBe(400);
	});

	test("env point-in-time and timestamp reads return the state", async () => {
		const { pitIds, createdAt } = await seedHistory();
		const token = scenario.seed.masterUser.token;

		const pitRes = await testRequest("/api/env/pit", {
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

		const pit2Res = await testRequest("/api/env/pit", {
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

		const timestampRes = await testRequest("/api/env/timestamp", {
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

	test("env diff compares two pits", async () => {
		const { pitIds } = await seedHistory();
		const res = await testRequest("/api/env/diff", {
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

	test("env point-in-time range rejects an inverted range", async () => {
		const token = scenario.seed.masterUser.token;
		expect(await createEnv(token, scenario.appId, scenario.envTypeId, "RANGE_KEY", SENTINEL)).toBe(201);

		const res = await testRequest("/api/env/diff/timestamp-range", {
			method: "POST",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				from_timestamp: "2026-12-10T00:00:00.000Z",
				to_timestamp: "2026-12-01T00:00:00.000Z",
			},
		});
		expect(res.status).toBe(400);

		const body = await res.text();
		expectNoSentinel(body);
		expectNoSentinel(await auditText(scenario.seed.org.id));
	});

	test("env timeline lists the changes for one key", async () => {
		await seedHistory();
		const res = await testRequest("/api/env/timeline/A", {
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

describe("env rollback branches", () => {
	test("env rollback to a pit restores earlier values", async () => {
		const { pitIds } = await seedHistory();
		const token = scenario.seed.masterUser.token;

		const rolled = await testRequest("/api/env/rollback/pit", {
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
		const rolledBody = await rolled.json<{ operations_performed: number; operations: Array<{ key: string; operation: string }> }>();
		expect(rolledBody.operations_performed).toBe(2);
		expect(rolledBody.operations.map(op => `${op.operation}:${op.key}`).sort()).toEqual([
			"DELETE:B",
			"UPDATE:A",
		]);
		expect((await readEnv(token, scenario.appId, scenario.envTypeId, "A")).value).toBe("a1");
		expect(await listKeys(token, scenario.appId, scenario.envTypeId)).toEqual(["A"]);

		const forward = await testRequest("/api/env/rollback/pit", {
			method: "POST",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				pit_id: pitIds[1],
			},
		});
		expect(forward.status).toBe(200);
		expect((await readEnv(token, scenario.appId, scenario.envTypeId, "A")).value).toBe("a1");
		expect((await readEnv(token, scenario.appId, scenario.envTypeId, "B")).value).toBe("b1");
	});

	test("env rollback to a timestamp restores earlier values", async () => {
		const { createdAt } = await seedHistory();
		const token = scenario.seed.masterUser.token;

		const res = await testRequest("/api/env/rollback/timestamp", {
			method: "POST",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				timestamp: new Date(Date.parse(createdAt[0]) + 5).toISOString(),
			},
		});
		expect(res.status).toBe(200);
		const body = await res.json<{ operations_performed: number; operations: Array<{ key: string; operation: string }> }>();
		expect(body.operations.map(op => `${op.operation}:${op.key}`).sort()).toEqual(["DELETE:B", "UPDATE:A"]);
		expect((await readEnv(token, scenario.appId, scenario.envTypeId, "A")).value).toBe("a1");
		expect(await listKeys(token, scenario.appId, scenario.envTypeId)).toEqual(["A"]);
	});

	test("env variable rollback to a pit restores one key", async () => {
		const { pitIds } = await seedHistory();
		const token = scenario.seed.masterUser.token;

		const res = await testRequest("/api/env/rollback/variable/A/pit", {
			method: "POST",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				pit_id: pitIds[0],
				rollback_message: "restore A",
			},
		});
		expect(res.status).toBe(200);
		expect((await readEnv(token, scenario.appId, scenario.envTypeId, "A")).value).toBe("a1");
		expect((await readEnv(token, scenario.appId, scenario.envTypeId, "B")).value).toBe("b1");
	});

	test("env variable rollback to a timestamp restores one key", async () => {
		const { createdAt } = await seedHistory();
		const token = scenario.seed.masterUser.token;

		const res = await testRequest("/api/env/rollback/variable/A/timestamp", {
			method: "POST",
			token,
			body: {
				app_id: scenario.appId,
				env_type_id: scenario.envTypeId,
				timestamp: new Date(Date.parse(createdAt[0]) + 5).toISOString(),
			},
		});
		expect(res.status).toBe(200);
		expect((await readEnv(token, scenario.appId, scenario.envTypeId, "A")).value).toBe("a1");
		expect((await readEnv(token, scenario.appId, scenario.envTypeId, "B")).value).toBe("b1");
	});
});
