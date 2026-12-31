import { afterEach, beforeAll, describe, expect, test } from "bun:test";

import { generateKeyPair, rsaLayerDecrypt } from "@/helpers/key-store";
import { DB } from "@/libs/db";
import { ChangeRequestService } from "@/services/change_request.service";
import { EnvService } from "@/services/env.service";
import { EnvStorePiTService } from "@/services/env_store_pit.service";
import { SecretService } from "@/services/secret.service";
import {
	seedApp,
	seedEnvType,
	seedOrg,
	seedUser,
	type SeedOrgResult,
} from "../helpers/db";
import { MockFGAClient, setupUserOrgTuples } from "../helpers/fga";
import { resetVaultStore } from "../helpers/kms";
import { testRequest } from "../helpers/request";

let seed: SeedOrgResult;
let requester: { id: string };
let reviewer: { id: string };
let appId: string;
let otherAppId: string;
let productionEnvTypeId: string;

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

	requester = await seedUser(seed.org.id, seed.roles.developer.id);
	setupUserOrgTuples(requester.id, seed.org.id, { can_view: true, can_edit: true });

	reviewer = await seedUser(seed.org.id, seed.roles.admin.id);
	setupUserOrgTuples(reviewer.id, seed.org.id, { is_admin: true, can_view: true, can_edit: true });

	const app = await seedApp(seed.org.id);
	appId = app.id;
	const otherApp = await seedApp(seed.org.id, { name: "Other App" });
	otherAppId = otherApp.id;

	const production = await seedEnvType(seed.org.id, appId, { name: "production", isProtected: true });
	productionEnvTypeId = production.id;

	await MockFGAClient.writeTuples([
		{ user: `app:${appId}`, relation: "app", object: `env_type:${productionEnvTypeId}` },
		{ user: `org:${seed.org.id}`, relation: "org", object: `env_type:${productionEnvTypeId}` },
		{ user: `org:${seed.org.id}`, relation: "org", object: `app:${appId}` },
		{ user: `org:${seed.org.id}`, relation: "org", object: `app:${otherAppId}` },
	]);
});

afterEach(() => {
	resetVaultStore();
});

async function createDirect(name: string, targetAppId = appId, envTypeId = productionEnvTypeId) {
	return ChangeRequestService.createDirect({
		org_id: seed.org.id,
		app_id: targetAppId,
		target_env_type_id: envTypeId,
		requested_by_user_id: requester.id,
		title: name,
		message: name,
		envs: [{ key: `API_HOST_${name}`, operation: "CREATE", proposed_value: "https://example.test" }],
	});
}

describe("change request list filter", () => {
	test("listChangeRequests(?app_id=) returns only that project", async () => {
		const thisApp = await createDirect("this-app");
		const otherEnv = await seedEnvType(seed.org.id, otherAppId, {
			name: "production-other",
			isProtected: true,
		});
		await MockFGAClient.writeTuples([
			{ user: `app:${otherAppId}`, relation: "app", object: `env_type:${otherEnv.id}` },
			{ user: `org:${seed.org.id}`, relation: "org", object: `env_type:${otherEnv.id}` },
		]);
		await createDirect("other-app", otherAppId, otherEnv.id);

		const filtered = await ChangeRequestService.listChangeRequests({
			org_id: seed.org.id,
			user_id: seed.masterUser.id,
			app_id: appId,
		});
		expect(filtered.every(row => row.app_id === appId)).toBe(true);
		expect(filtered.some(row => row.id === thisApp.id)).toBe(true);
	});
});

describe("change request read access", () => {
	const listed = async (token: string, query = "") => {
		const res = await testRequest(`/api/change_request${query}`, { token });
		expect(res.status).toBe(200);
		return res.json<Array<{ id: string; app_id: string; env_items: object[]; env_item_count: number }>>();
	};

	test("the list names the changed keys and leaves their values out", async () => {
		const created = await createDirect("no-values");
		const viewer = await seedUser(seed.org.id, seed.roles.viewer.id);
		setupUserOrgTuples(viewer.id, seed.org.id, { can_view: true });

		const rows = await listed(viewer.token);
		const row = rows.find(item => item.id === created.id)!;
		expect(row.env_item_count).toBe(1);
		expect(row.env_items).toHaveLength(1);
		expect(row.env_items[0]).toMatchObject({ key: "API_HOST_no-values", operation: "CREATE" });
		expect(row.env_items[0]).not.toHaveProperty("proposed_value");
		expect(row.env_items[0]).not.toHaveProperty("previous_value");
		expect(JSON.stringify(rows)).not.toContain("https://example.test");

		const single = await testRequest(`/api/change_request/${created.id}`, { token: viewer.token });
		expect(single.status).toBe(200);
		const body = await single.json<{ env_items: Array<{ proposed_value: string }> }>();
		expect(body.env_items[0]?.proposed_value).toBe("https://example.test");
	});

	test("a member who cannot view projects sees no requests and cannot open one", async () => {
		const created = await createDirect("no-access");
		const billing = await seedUser(seed.org.id, seed.roles.admin.id);
		setupUserOrgTuples(billing.id, seed.org.id, { have_billing_options: true });

		expect(await listed(billing.token)).toEqual([]);
		expect(await listed(billing.token, `?app_id=${appId}`)).toEqual([]);
		const single = await testRequest(`/api/change_request/${created.id}`, { token: billing.token });
		expect(single.status).toBe(403);
		expect(await single.text()).not.toContain("https://example.test");
	});

	test("access to one project shows only its requests", async () => {
		const mine = await createDirect("granted-app");
		const otherEnv = await seedEnvType(seed.org.id, otherAppId, { name: "production-hidden", isProtected: true });
		await MockFGAClient.writeTuples([
			{ user: `app:${otherAppId}`, relation: "app", object: `env_type:${otherEnv.id}` },
			{ user: `org:${seed.org.id}`, relation: "org", object: `env_type:${otherEnv.id}` },
		]);
		const hidden = await createDirect("hidden-app", otherAppId, otherEnv.id);
		const member = await seedUser(seed.org.id, seed.roles.admin.id);
		await MockFGAClient.writeTuples([{ user: `user:${member.id}`, relation: "viewer", object: `app:${appId}` }]);

		const ids = (await listed(member.token)).map(row => row.id);
		expect(ids).toContain(mine.id);
		expect(ids).not.toContain(hidden.id);
		expect((await testRequest(`/api/change_request/${mine.id}`, { token: member.token })).status).toBe(200);
		expect((await testRequest(`/api/change_request/${hidden.id}`, { token: member.token })).status).toBe(403);
	});

	test("a requester keeps sight of their own request", async () => {
		const editor = await seedUser(seed.org.id, seed.roles.admin.id);
		setupUserOrgTuples(editor.id, seed.org.id, { can_view: true, can_edit: true });
		const own = await ChangeRequestService.createDirect({
			org_id: seed.org.id,
			app_id: appId,
			target_env_type_id: productionEnvTypeId,
			requested_by_user_id: editor.id,
			title: "own",
			message: "own",
			envs: [{ key: "OWN_KEY", operation: "CREATE", proposed_value: "own-value" }],
		});
		await MockFGAClient.deleteTuples([
			{ user: `user:${editor.id}`, relation: "can_view", object: `org:${seed.org.id}` },
			{ user: `user:${editor.id}`, relation: "can_edit", object: `org:${seed.org.id}` },
		]);

		expect((await listed(editor.token)).map(row => row.id)).toEqual([own.id]);
		expect((await testRequest(`/api/change_request/${own.id}`, { token: editor.token })).status).toBe(200);
	});
});

describe("change request compare-and-swap", () => {
	test("viewer cannot approve a pending request", async () => {
		const created = await createDirect("viewer-approve");
		const viewer = await seedUser(seed.org.id, seed.roles.viewer.id);
		setupUserOrgTuples(viewer.id, seed.org.id, { can_view: true });
		await expect(
			ChangeRequestService.approveChangeRequest({
				id: created.id,
				org_id: seed.org.id,
				reviewer_user_id: viewer.id,
			}),
		).rejects.toThrow("permission to approve");
	});

	test("requester cannot approve their own request", async () => {
		const created = await createDirect("self-approve");
		await expect(
			ChangeRequestService.approveChangeRequest({
				id: created.id,
				org_id: seed.org.id,
				reviewer_user_id: requester.id,
			}),
		).rejects.toThrow("Requesters cannot approve");
	});

	test("org admin can approve their own request", async () => {
		const created = await ChangeRequestService.createDirect({
			org_id: seed.org.id,
			app_id: appId,
			target_env_type_id: productionEnvTypeId,
			requested_by_user_id: reviewer.id,
			title: "admin-self-approve",
			message: "admin-self-approve",
			envs: [{ key: "API_HOST_ADMIN_SELF", operation: "CREATE", proposed_value: "https://example.test" }],
		});
		const approved = await ChangeRequestService.approveChangeRequest({
			id: created.id,
			org_id: seed.org.id,
			reviewer_user_id: reviewer.id,
		});
		expect(approved.status).toBe("approved");
		expect(approved.reviewed_by_user_id).toBe(reviewer.id);
	});

	test("concurrent approve allows only one winner", async () => {
		const created = await createDirect("concurrent-approve");
		const results = await Promise.allSettled([
			ChangeRequestService.approveChangeRequest({
				id: created.id,
				org_id: seed.org.id,
				reviewer_user_id: seed.masterUser.id,
			}),
			ChangeRequestService.approveChangeRequest({
				id: created.id,
				org_id: seed.org.id,
				reviewer_user_id: reviewer.id,
			}),
		]);
		const fulfilled = results.filter(result => result.status === "fulfilled");
		const rejected = results.filter(result => result.status === "rejected");
		expect(fulfilled).toHaveLength(1);
		expect(rejected).toHaveLength(1);

		const fetched = await ChangeRequestService.getChangeRequest(created.id, seed.org.id);
		expect(fetched.status).toBe("approved");
		expect(fetched.reviewed_by_user_id).toBeTruthy();
	});

	test("reject and cancel cannot steal a claimed approve", async () => {
		const created = await createDirect("claim-then-reject");
		const db = await (await import("@/libs/db")).DB.getInstance();
		await db
			.updateTable("change_request")
			.set({
				status: "applying",
				reviewed_by_user_id: seed.masterUser.id,
				reviewed_at: new Date(),
				updated_at: new Date(),
			})
			.where("id", "=", created.id)
			.execute();

		await expect(
			ChangeRequestService.rejectChangeRequest({
				id: created.id,
				org_id: seed.org.id,
				reviewer_user_id: reviewer.id,
				rejection_reason: "too late",
			}),
		).rejects.toThrow("Only pending requests can be reviewed");

		await expect(
			ChangeRequestService.cancelChangeRequest({
				id: created.id,
				org_id: seed.org.id,
				requester_user_id: requester.id,
			}),
		).rejects.toThrow("Only pending requests can be cancelled");
	});

	test("failed apply can be retried by any authorized reviewer", async () => {
		const created = await createDirect("retry-failed");
		const db = await (await import("@/libs/db")).DB.getInstance();
		await db
			.updateTable("change_request")
			.set({
				status: "failed",
				reviewed_by_user_id: seed.masterUser.id,
				reviewed_at: new Date(),
				updated_at: new Date(),
			})
			.where("id", "=", created.id)
			.execute();

		const retried = await ChangeRequestService.approveChangeRequest({
			id: created.id,
			org_id: seed.org.id,
			reviewer_user_id: reviewer.id,
		});
		expect(retried.status).toBe("approved");
		expect(retried.reviewed_by_user_id).toBe(reviewer.id);
	});

	test("applying cannot be reclaimed", async () => {
		const created = await createDirect("applying-lock");
		const db = await (await import("@/libs/db")).DB.getInstance();
		await db
			.updateTable("change_request")
			.set({
				status: "applying",
				reviewed_by_user_id: seed.masterUser.id,
				reviewed_at: new Date(),
				updated_at: new Date(),
			})
			.where("id", "=", created.id)
			.execute();

		await expect(
			ChangeRequestService.approveChangeRequest({
				id: created.id,
				org_id: seed.org.id,
				reviewer_user_id: seed.masterUser.id,
			}),
		).rejects.toThrow("Only pending or failed requests can be approved");
	});

	test("CREATE env that collides with an existing secret stays failed", async () => {
		const { SecretService } = await import("@/services/secret.service");
		const key = `COLLIDE_${crypto.randomUUID().slice(0, 8)}`;
		await SecretService.createSecret(
			{
				key,
				value: "already-a-secret",
				app_id: appId,
				org_id: seed.org.id,
				env_type_id: productionEnvTypeId,
				user_id: seed.masterUser.id,
			},
			{ allowProtected: true },
		);

		const created = await ChangeRequestService.createDirect({
			org_id: seed.org.id,
			app_id: appId,
			target_env_type_id: productionEnvTypeId,
			requested_by_user_id: requester.id,
			title: "cross-type-create",
			message: "cross-type-create",
			envs: [{ key, operation: "CREATE", proposed_value: "https://example.test" }],
		});

		await expect(
			ChangeRequestService.approveChangeRequest({
				id: created.id,
				org_id: seed.org.id,
				reviewer_user_id: seed.masterUser.id,
			}),
		).rejects.toThrow(/already exists as a secret/i);

		const failed = await ChangeRequestService.getChangeRequest(created.id, seed.org.id);
		expect(failed.status).toBe("failed");
	});

	test("apply throw marks the request failed", async () => {
		const { EnvService } = await import("@/services/env.service");
		const created = await createDirect("apply-throw");
		const original = EnvService.createEnv;
		let calls = 0;
		EnvService.createEnv = (async (...args: Parameters<typeof original>) => {
			calls += 1;
			if (calls === 1) {
				throw new Error("simulated apply crash");
			}
			return original(...args);
		}) as typeof original;

		try {
			await expect(
				ChangeRequestService.approveChangeRequest({
					id: created.id,
					org_id: seed.org.id,
					reviewer_user_id: seed.masterUser.id,
				}),
			).rejects.toThrow("simulated apply crash");
		} finally {
			EnvService.createEnv = original;
		}

		const failed = await ChangeRequestService.getChangeRequest(created.id, seed.org.id);
		expect(failed.status).toBe("failed");
		expect(failed.reviewed_by_user_id).toBe(seed.masterUser.id);

		const retried = await ChangeRequestService.approveChangeRequest({
			id: created.id,
			org_id: seed.org.id,
			reviewer_user_id: seed.masterUser.id,
		});
		expect(retried.status).toBe("approved");
	});
});

function assertSealed(stored: string | null | undefined, ...plaintexts: string[]) {
	expect(stored?.startsWith("KMS:v1:")).toBe(true);
	const serialized = JSON.stringify(stored);
	for (const plaintext of plaintexts) {
		expect(stored).not.toContain(plaintext);
		expect(serialized).not.toContain(plaintext);
	}
}

async function envItemRow(changeRequestId: string) {
	const db = await DB.getInstance();
	return db
		.selectFrom("change_request_env_item")
		.selectAll()
		.where("change_request_id", "=", changeRequestId)
		.executeTakeFirstOrThrow();
}

async function secretItemRow(changeRequestId: string) {
	const db = await DB.getInstance();
	return db
		.selectFrom("change_request_secret_item")
		.selectAll()
		.where("change_request_id", "=", changeRequestId)
		.executeTakeFirstOrThrow();
}

describe("change request value storage", () => {
	test("new rows seal env previous and proposed values and apply decrypts them", async () => {
		const previous = `previous value ${crypto.randomUUID()}`;
		const proposed = `proposed value ${crypto.randomUUID()}`;
		const key = `HOST_${crypto.randomUUID().slice(0, 8)}`;
		await EnvService.createEnv(
			{
				key,
				value: previous,
				app_id: appId,
				org_id: seed.org.id,
				env_type_id: productionEnvTypeId,
				user_id: seed.masterUser.id,
			},
			{ allowProtected: true },
		);

		const created = await ChangeRequestService.createDirect({
			org_id: seed.org.id,
			app_id: appId,
			target_env_type_id: productionEnvTypeId,
			requested_by_user_id: requester.id,
			title: "Seal env values",
			message: "Review without storing plaintext",
			envs: [{ key, operation: "UPDATE", proposed_value: proposed }],
		});
		expect(created.env_items[0]?.previous_value).toBe(previous);
		expect(created.env_items[0]?.proposed_value).toBe(proposed);

		const stored = await envItemRow(created.id);
		assertSealed(stored.previous_value, previous, proposed);
		assertSealed(stored.proposed_value, previous, proposed);
		expect(JSON.stringify(stored)).not.toContain(previous);
		expect(JSON.stringify(stored)).not.toContain(proposed);

		const approved = await ChangeRequestService.approveChangeRequest({
			id: created.id,
			org_id: seed.org.id,
			reviewer_user_id: seed.masterUser.id,
		});
		expect(approved.status).toBe("approved");
		const applied = await EnvService.getEnv({
			key,
			app_id: appId,
			org_id: seed.org.id,
			env_type_id: productionEnvTypeId,
			user_id: seed.masterUser.id,
		});
		expect(applied?.value).toBe(proposed);

		const afterApply = await envItemRow(created.id);
		assertSealed(afterApply.previous_value, previous, proposed);
		assertSealed(afterApply.proposed_value, previous, proposed);
	});

	test("promotion snapshots do not store env plaintext", async () => {
		const proposed = `promoted value ${crypto.randomUUID()}`;
		const key = `PROMO_${crypto.randomUUID().slice(0, 8)}`;
		const staging = await seedEnvType(seed.org.id, appId, {
			name: `staging-${crypto.randomUUID().slice(0, 8)}`,
			isProtected: false,
			isDefault: false,
		});
		await MockFGAClient.writeTuples([
			{ user: `app:${appId}`, relation: "app", object: `env_type:${staging.id}` },
			{ user: `org:${seed.org.id}`, relation: "org", object: `env_type:${staging.id}` },
		]);
		await EnvService.createEnv({
			key,
			value: proposed,
			app_id: appId,
			org_id: seed.org.id,
			env_type_id: staging.id,
			user_id: seed.masterUser.id,
		});
		await EnvStorePiTService.createEnvStorePiT({
			org_id: seed.org.id,
			app_id: appId,
			env_type_id: staging.id,
			change_request_message: "seed source",
			user_id: seed.masterUser.id,
			envs: [{ key, value: proposed, operation: "CREATE" }],
		});

		const created = await ChangeRequestService.createPromotion({
			org_id: seed.org.id,
			app_id: appId,
			source_env_type_id: staging.id,
			target_env_type_id: productionEnvTypeId,
			requested_by_user_id: requester.id,
			title: "Promote sealed snapshot",
			message: "Snapshot must not keep plaintext",
		});
		expect(created.env_items.find(item => item.key === key)?.proposed_value).toBe(proposed);

		const stored = await envItemRow(created.id);
		assertSealed(stored.proposed_value, proposed);
		expect(stored.previous_value).toBeNull();
		expect(JSON.stringify(stored)).not.toContain(proposed);
	});

	test("secret change requests do not store plaintext secret values", async () => {
		const plaintext = `secret value ${crypto.randomUUID()}`;
		const key = `TOKEN_${crypto.randomUUID().slice(0, 8)}`;
		const { publicKey, privateKey } = generateKeyPair();
		const secretApp = await seedApp(seed.org.id, {
			name: "Sealed secret app",
			enableSecrets: true,
			publicKey,
		});
		const secretEnv = await seedEnvType(seed.org.id, secretApp.id, {
			name: "production",
			isProtected: true,
			isDefault: false,
		});
		await MockFGAClient.writeTuples([
			{ user: `app:${secretApp.id}`, relation: "app", object: `env_type:${secretEnv.id}` },
			{ user: `org:${seed.org.id}`, relation: "org", object: `env_type:${secretEnv.id}` },
			{ user: `org:${seed.org.id}`, relation: "org", object: `app:${secretApp.id}` },
		]);

		const created = await ChangeRequestService.createDirect({
			org_id: seed.org.id,
			app_id: secretApp.id,
			target_env_type_id: secretEnv.id,
			requested_by_user_id: requester.id,
			title: "Seal secret",
			message: "Secret value stays out of the row",
			secrets: [{ key, operation: "CREATE", proposed_value: plaintext }],
		});
		expect(created.secret_items[0]?.proposed_value).toBe("[redacted]");
		expect(JSON.stringify(created.secret_items)).not.toContain(plaintext);

		const stored = await secretItemRow(created.id);
		assertSealed(stored.proposed_value, plaintext);
		expect(stored.previous_value).toBeNull();
		expect(JSON.stringify(stored)).not.toContain(plaintext);

		const approved = await ChangeRequestService.approveChangeRequest({
			id: created.id,
			org_id: seed.org.id,
			reviewer_user_id: seed.masterUser.id,
		});
		expect(approved.status).toBe("approved");
		const applied = await SecretService.getSecret({
			key,
			app_id: secretApp.id,
			org_id: seed.org.id,
			env_type_id: secretEnv.id,
			user_id: seed.masterUser.id,
		});
		expect(applied?.value.startsWith("RSA:") || applied?.value.startsWith("HYB:")).toBe(true);
		expect(rsaLayerDecrypt(applied!.value, privateKey)).toBe(plaintext);
		const afterApply = await secretItemRow(created.id);
		assertSealed(afterApply.proposed_value, plaintext);
	});

	test("unreadable ciphertext fails closed and does not apply", async () => {
		const proposed = `do not apply ${crypto.randomUUID()}`;
		const key = `FAIL_${crypto.randomUUID().slice(0, 8)}`;
		const created = await ChangeRequestService.createDirect({
			org_id: seed.org.id,
			app_id: appId,
			target_env_type_id: productionEnvTypeId,
			requested_by_user_id: requester.id,
			title: "Corrupt seal",
			message: "Apply must fail closed",
			envs: [{ key, operation: "CREATE", proposed_value: proposed }],
		});
		const db = await DB.getInstance();
		await db
			.updateTable("change_request_env_item")
			.set({ proposed_value: "KMS:v1:missing:bm90LWNpcGhlcnRleHQ" })
			.where("change_request_id", "=", created.id)
			.execute();

		await expect(ChangeRequestService.getChangeRequest(created.id, seed.org.id)).rejects.toThrow(
			/could not be decrypted/,
		);
		await expect(
			ChangeRequestService.approveChangeRequest({
				id: created.id,
				org_id: seed.org.id,
				reviewer_user_id: seed.masterUser.id,
			}),
		).rejects.toThrow(/could not be decrypted/);

		const status = await db
			.selectFrom("change_request")
			.select("status")
			.where("id", "=", created.id)
			.executeTakeFirstOrThrow();
		expect(status.status).toBe("failed");
		const applied = await EnvService.getEnv({
			key,
			app_id: appId,
			org_id: seed.org.id,
			env_type_id: productionEnvTypeId,
			user_id: seed.masterUser.id,
		});
		expect(applied).toBeUndefined();
		const stored = await envItemRow(created.id);
		expect(stored.proposed_value).toBe("KMS:v1:missing:bm90LWNpcGhlcnRleHQ");
		expect(stored.proposed_value).not.toContain(proposed);
	});

	test("legacy plaintext rows still apply and are not rewritten", async () => {
		const legacy = `legacy value ${crypto.randomUUID()}`;
		const key = `LEGACY_${crypto.randomUUID().slice(0, 8)}`;
		const created = await ChangeRequestService.createDirect({
			org_id: seed.org.id,
			app_id: appId,
			target_env_type_id: productionEnvTypeId,
			requested_by_user_id: requester.id,
			title: "Legacy row",
			message: "Old plaintext is not scrubbed here",
			envs: [{ key, operation: "CREATE", proposed_value: "replaced-before-approve" }],
		});
		const db = await DB.getInstance();
		await db
			.updateTable("change_request_env_item")
			.set({ proposed_value: legacy, previous_value: null })
			.where("change_request_id", "=", created.id)
			.execute();

		const approved = await ChangeRequestService.approveChangeRequest({
			id: created.id,
			org_id: seed.org.id,
			reviewer_user_id: seed.masterUser.id,
		});
		expect(approved.status).toBe("approved");
		expect(approved.env_items[0]?.proposed_value).toBe(legacy);

		const stored = await envItemRow(created.id);
		expect(stored.proposed_value).toBe(legacy);
		const applied = await EnvService.getEnv({
			key,
			app_id: appId,
			org_id: seed.org.id,
			env_type_id: productionEnvTypeId,
			user_id: seed.masterUser.id,
		});
		expect(applied?.value).toBe(legacy);
	});
});
