import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, test } from "bun:test";

import { generateKeyPair, rsaLayerDecrypt } from "@/helpers/key-store";
import { applyMcpChange, type ApplyResult } from "@/services/mcp/mcp-apply.service";
import { getSecretRef, listSecretRefs } from "@/services/mcp/mcp-read.service";
import {
	MCP_SECRET_VALUE_FORBIDDEN_CODE,
	MCP_SECRET_VALUE_FORBIDDEN_MESSAGE,
} from "@/services/mcp/mcp-secret-guardrail";
import { stageMcpChange, type StageInput, type StageResult } from "@/services/mcp/mcp-stage.service";
import { MCP_SECRET_STUB, maskedSecret } from "@/services/mcp/redaction";
import { AppService } from "@/services/app.service";
import { SecretService } from "@/services/secret.service";
import { SecretStorePiTService } from "@/services/secret_store_pit.service";

import { getDB, seedApp, seedEnvType, seedOrg } from "../helpers/db";
import { MockFGAClient, setupUserOrgTuples } from "../helpers/fga";
import { resetVaultStore } from "../helpers/kms";

/** Sentinel stored value. It must never appear in a masked view. */
const SENTINEL = "sentinel-value-DEV-187-never-print-me";

function stageInput(
	orgId: string,
	agentClientId: string,
	appId: string,
	envTypeId: string,
	key: string,
	value: string,
): StageInput {
	return { orgId, agentClientId, appId, envTypeId, key, value };
}

function expectFailure(
	result: StageResult | ApplyResult,
	status: 400 | 403 | 404 | 409 | 422,
	code: string,
) {
	expect(result.ok).toBe(false);
	if (result.ok) return;
	expect(result.status).toBe(status);
	expect(result.code).toBe(code);
}

async function insertPendingChange(input: {
	orgId: string;
	agentClientId: string;
	appId: string;
	envTypeId: string;
	key: string;
	value: string;
}) {
	const db = await getDB();
	const id = randomUUID();
	const now = new Date();
	await db
		.insertInto("mcp_change_request")
		.values({
			id,
			org_id: input.orgId,
			agent_client_id: input.agentClientId,
			app_id: input.appId,
			env_type_id: input.envTypeId,
			key: input.key,
			proposed_value: input.value,
			operation: "CREATE",
			status: "pending",
			applied_at: null,
			created_at: now,
			updated_at: now,
		})
		.execute();
	return id;
}

async function seedAgentClient(orgId: string) {
	const db = await getDB();
	const id = randomUUID();
	await db
		.insertInto("mcp_agent_client")
		.values({
			id,
			org_id: orgId,
			client_id: `agent_${id.slice(0, 12)}`,
			client_name: "Read/apply coverage agent",
			secret_hash: randomUUID(),
			approval_status: "approved",
			approved_at: new Date(),
			revoked_at: null,
			created_at: new Date(),
			updated_at: new Date(),
		})
		.execute();
	return id;
}

async function secretRows(orgId: string, appId: string, envTypeId: string, key: string) {
	const db = await getDB();
	return db
		.selectFrom("mcp_secret")
		.select(["id", "value"])
		.where("org_id", "=", orgId)
		.where("app_id", "=", appId)
		.where("env_type_id", "=", envTypeId)
		.where("key", "=", key)
		.execute();
}

async function changeStatus(id: string) {
	const db = await getDB();
	const row = await db
		.selectFrom("mcp_change_request")
		.select(["status", "applied_at"])
		.where("id", "=", id)
		.executeTakeFirst();
	return row ?? null;
}

function expectMaskedView(view: { reference: string; stub: string; key: string }, key: string) {
	expect(Object.keys(view).sort()).toEqual(["key", "reference", "stub"]);
	expect(Object.prototype.hasOwnProperty.call(view, "value")).toBe(false);
	expect(view.reference.startsWith("secret://")).toBe(true);
	expect(view.stub).toBe(MCP_SECRET_STUB);
	expect(view.key).toBe(key);
	expect(JSON.stringify(view).includes(SENTINEL)).toBe(false);
}

describe("mcp read/apply", () => {
	afterEach(() => {
		resetVaultStore();
	});

	test("stage rejects a bad key, project, or environment", async () => {
		const seed = await seedOrg();
		const other = await seedOrg();
		const app = await seedApp(seed.org.id);
		const envType = await seedEnvType(seed.org.id, app.id);
		const otherApp = await seedApp(seed.org.id);
		const otherEnv = await seedEnvType(seed.org.id, otherApp.id);
		const foreignApp = await seedApp(other.org.id);
		const agentClientId = await seedAgentClient(seed.org.id);

		for (const key of ["", "   ", "K".repeat(129), "BAD\u0000KEY"]) {
			const rejected = await stageMcpChange(stageInput(seed.org.id, agentClientId, app.id, envType.id, key, ""));
			expectFailure(rejected, 400, "MCP_CHANGE_INVALID");
		}
		for (const value of ["secret", "x".repeat(16_385)]) {
			const rejected = await stageMcpChange(stageInput(seed.org.id, agentClientId, app.id, envType.id, "API_TOKEN", value));
			expectFailure(rejected, 422, MCP_SECRET_VALUE_FORBIDDEN_CODE);
			if (!rejected.ok) expect(rejected.error).toBe(MCP_SECRET_VALUE_FORBIDDEN_MESSAGE);
		}

		const wrongOrg = await stageMcpChange(
			stageInput(seed.org.id, agentClientId, foreignApp.id, envType.id, "API_TOKEN", ""),
		);
		expectFailure(wrongOrg, 404, "MCP_PROJECT_NOT_FOUND");

		const missingProject = await stageMcpChange(
			stageInput(seed.org.id, agentClientId, randomUUID(), envType.id, "API_TOKEN", ""),
		);
		expectFailure(missingProject, 404, "MCP_PROJECT_NOT_FOUND");

		const wrongEnv = await stageMcpChange(
			stageInput(seed.org.id, agentClientId, app.id, otherEnv.id, "API_TOKEN", ""),
		);
		expectFailure(wrongEnv, 404, "MCP_ENV_NOT_FOUND");

		const missingEnv = await stageMcpChange(stageInput(seed.org.id, agentClientId, app.id, randomUUID(), "API_TOKEN", ""));
		expectFailure(missingEnv, 404, "MCP_ENV_NOT_FOUND");

		const staged = await stageMcpChange(stageInput(seed.org.id, agentClientId, app.id, envType.id, "API_TOKEN", ""));
		expect(staged.ok).toBe(true);

		const db = await getDB();
		const rows = await db.selectFrom("mcp_change_request").select(["id"]).where("org_id", "=", seed.org.id).execute();
		expect(rows).toHaveLength(1);
	});

	test("apply writes the product vault once and refuses an empty value", async () => {
		const seed = await seedOrg();
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const keys = generateKeyPair();
		const app = await seedApp(seed.org.id, {
			enableSecrets: true,
			isManagedSecret: true,
			publicKey: keys.publicKey,
			privateKey: keys.privateKey,
		});
		const envType = await seedEnvType(seed.org.id, app.id);
		await MockFGAClient.writeTuples([
			{ user: `app:${app.id}`, relation: "app", object: `env_type:${envType.id}` },
			{ user: `org:${seed.org.id}`, relation: "org", object: `env_type:${envType.id}` },
			{ user: `org:${seed.org.id}`, relation: "org", object: `app:${app.id}` },
		]);
		const agentClientId = await seedAgentClient(seed.org.id);
		const key = "API_TOKEN";
		const other = await seedOrg();

		const missing = await applyMcpChange({
			id: randomUUID(),
			orgId: seed.org.id,
			reviewerUserId: seed.masterUser.id,
		});
		expectFailure(missing, 404, "MCP_CHANGE_NOT_FOUND");

		const empty = await stageMcpChange(stageInput(seed.org.id, agentClientId, app.id, envType.id, key, ""));
		expect(empty.ok).toBe(true);
		if (!empty.ok) return;
		const emptyApplied = await applyMcpChange({
			id: empty.id,
			orgId: seed.org.id,
			reviewerUserId: seed.masterUser.id,
		});
		expectFailure(emptyApplied, 422, "MCP_SECRET_VALUE_REQUIRED");
		expect(await secretRows(seed.org.id, app.id, envType.id, key)).toHaveLength(0);

		const noReviewer = await applyMcpChange({
			id: empty.id,
			orgId: seed.org.id,
			reviewerUserId: "",
			value: "operator-value",
		});
		expectFailure(noReviewer, 400, "MCP_REVIEWER_REQUIRED");

		const foreign = await applyMcpChange({
			id: empty.id,
			orgId: other.org.id,
			reviewerUserId: other.masterUser.id,
			value: "operator-value",
		});
		expectFailure(foreign, 404, "MCP_CHANGE_NOT_FOUND");
		expect(await changeStatus(empty.id)).toEqual({ status: "pending", applied_at: null });

		const applied = await applyMcpChange({
			id: empty.id,
			orgId: seed.org.id,
			reviewerUserId: seed.masterUser.id,
			value: "first-value",
		});
		expect(applied).toEqual({ ok: true, id: empty.id, status: "approved" });
		expect(await secretRows(seed.org.id, app.id, envType.id, key)).toHaveLength(0);
		expect((await changeStatus(empty.id))?.status).toBe("approved");
		let pit = await SecretStorePiTService.getCurrentSecretState({
			org_id: seed.org.id,
			app_id: app.id,
			env_type_id: envType.id,
		});
		expect(pit.map(row => row.key)).toEqual([key]);

		const secondId = await insertPendingChange({
			orgId: seed.org.id,
			agentClientId,
			appId: app.id,
			envTypeId: envType.id,
			key,
			value: "second-value",
		});
		const updated = await applyMcpChange({
			id: secondId,
			orgId: seed.org.id,
			reviewerUserId: seed.masterUser.id,
		});
		expect(updated).toEqual({ ok: true, id: secondId, status: "approved" });
		pit = await SecretStorePiTService.getCurrentSecretState({
			org_id: seed.org.id,
			app_id: app.id,
			env_type_id: envType.id,
		});
		expect(rsaLayerDecrypt(pit.find(row => row.key === key)!.value, keys.privateKey)).toBe("second-value");
		expect(await secretRows(seed.org.id, app.id, envType.id, key)).toHaveLength(0);

		for (const id of [empty.id, secondId]) {
			const replay = await applyMcpChange({
				id,
				orgId: seed.org.id,
				reviewerUserId: seed.masterUser.id,
				value: SENTINEL,
			});
			expect(replay).toEqual({ ok: true, id, status: "approved" });
		}
		pit = await SecretStorePiTService.getCurrentSecretState({
			org_id: seed.org.id,
			app_id: app.id,
			env_type_id: envType.id,
		});
		expect(rsaLayerDecrypt(pit.find(row => row.key === key)!.value, keys.privateKey)).toBe("second-value");
	});

	test("apply encrypts with the project key in the vault and in the history", async () => {
		const seed = await seedOrg();
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const agentClientId = await seedAgentClient(seed.org.id);
		const keys = generateKeyPair();
		const withKey = await seedApp(seed.org.id, {
			enableSecrets: true,
			isManagedSecret: true,
			publicKey: keys.publicKey,
			privateKey: keys.privateKey,
		});
		// Older projects have secrets turned on and no stored key.
		const withoutKey = await seedApp(seed.org.id, { enableSecrets: true });

		for (const app of [withKey, withoutKey]) {
			const envType = await seedEnvType(seed.org.id, app.id);
			await MockFGAClient.writeTuples([
				{ user: `app:${app.id}`, relation: "app", object: `env_type:${envType.id}` },
				{ user: `org:${seed.org.id}`, relation: "org", object: `env_type:${envType.id}` },
				{ user: `org:${seed.org.id}`, relation: "org", object: `app:${app.id}` },
			]);
			const scope = { org_id: seed.org.id, app_id: app.id, env_type_id: envType.id };
			const staged = await stageMcpChange(stageInput(seed.org.id, agentClientId, app.id, envType.id, "API_TOKEN", ""));
			if (!staged.ok) throw new Error(staged.error);
			const applied = await applyMcpChange({
				id: staged.id,
				orgId: seed.org.id,
				reviewerUserId: seed.masterUser.id,
				value: SENTINEL,
			});
			expect(applied.ok).toBe(true);

			const stored = await SecretService.getSecret({ ...scope, key: "API_TOKEN", user_id: seed.masterUser.id });
			const [history] = await SecretStorePiTService.getCurrentSecretState(scope);
			expect(stored?.value).not.toContain(SENTINEL);
			expect(history?.value).not.toContain(SENTINEL);
			const privateKey = await AppService.getManagedAppPrivateKey(app.id);
			expect(rsaLayerDecrypt(stored!.value, privateKey)).toBe(SENTINEL);
			expect(rsaLayerDecrypt(history!.value, privateKey)).toBe(SENTINEL);
		}
	});

	test("secret ref view omits the stored value", async () => {
		const seed = await seedOrg();
		const other = await seedOrg();
		const app = await seedApp(seed.org.id);
		const envType = await seedEnvType(seed.org.id, app.id);
		const key = "DB_PASSWORD";

		const listedEmpty = await listSecretRefs(seed.org.id, app.id, envType.id);
		expect(listedEmpty?.view.secrets).toEqual([]);
		const db = await getDB();
		await db
			.insertInto("mcp_secret")
			.values({
				id: randomUUID(),
				org_id: seed.org.id,
				app_id: app.id,
				env_type_id: envType.id,
				key,
				value: SENTINEL,
				created_at: new Date(),
				updated_at: new Date(),
			})
			.execute();
		expect((await listSecretRefs(seed.org.id, app.id, envType.id))?.view.secrets).toEqual([]);

		await SecretStorePiTService.createSecretStorePiT({
			org_id: seed.org.id,
			app_id: app.id,
			env_type_id: envType.id,
			change_request_message: "seed product vault",
			user_id: seed.masterUser.id,
			envs: [{ key, value: SENTINEL, operation: "CREATE" }],
		});

		const listed = await listSecretRefs(seed.org.id, app.id, envType.id);
		expect(listed).not.toBeNull();
		expect(listed?.view.secrets).toHaveLength(1);
		expect(listed?.stored).toEqual([]);
		const first = listed?.view.secrets[0];
		expect(first).toEqual(maskedSecret({ org_id: seed.org.id, app_id: app.id, env_type_id: envType.id, key }));
		if (first) expectMaskedView(first, key);
		expect(JSON.stringify(listed?.view).includes(SENTINEL)).toBe(false);

		const single = await getSecretRef(seed.org.id, app.id, envType.id, key);
		expect(single?.missing).toBe(false);
		const masked = maskedSecret({ org_id: seed.org.id, app_id: app.id, env_type_id: envType.id, key });
		if (single && single.missing === false) {
			expect(single.view).toEqual(masked);
			expectMaskedView(single.view, key);
			expect(single.stored).toBe("");
		}
		expect(JSON.stringify(single && single.missing === false ? single.view : null).includes(SENTINEL)).toBe(false);

		const absent = await getSecretRef(seed.org.id, app.id, envType.id, "MISSING_KEY");
		expect(absent).toEqual({ missing: true });

		expect(await listSecretRefs(seed.org.id, randomUUID(), envType.id)).toBeNull();
		expect(await getSecretRef(seed.org.id, randomUUID(), envType.id, key)).toBeNull();
		expect(await listSecretRefs(other.org.id, app.id, envType.id)).toBeNull();
		expect(await getSecretRef(other.org.id, app.id, envType.id, key)).toBeNull();
	});
});
