import { afterEach, beforeAll, describe, expect, test } from "bun:test";

import { generateKeyPair } from "@/helpers/key-store";
import { AppService } from "@/services/app.service";
import { KeyValidationService } from "@/services/key_validation.service";

import {
	cleanupDB,
	seedApp,
	seedEnvType,
	seedOrg,
	seedUser,
	type SeedOrgResult,
} from "../helpers/db";
import { MockFGAClient, resetFGA, setupUserOrgTuples } from "../helpers/fga";
import { MockKMSClient, resetVaultStore } from "../helpers/kms";
import { testRequest } from "../helpers/request";

const ABSENT_SENTINEL = "cln203-vault-scope-sentinel";

let seed: SeedOrgResult;
let member: { id: string; token: string };
let appA: string;
let envA: string;
let appB: string;
let envB: string;

type VaultCalls = { vaultRead: number; vaultWrite: number };

function trackVault() {
	const calls: VaultCalls = { vaultRead: 0, vaultWrite: 0 };
	const read = MockKMSClient.vaultRead;
	const write = MockKMSClient.vaultWrite;
	MockKMSClient.vaultRead = (async (...args: Parameters<typeof read>) => {
		calls.vaultRead += 1;
		return read(...args);
	}) as typeof read;
	MockKMSClient.vaultWrite = (async (...args: Parameters<typeof write>) => {
		calls.vaultWrite += 1;
		return write(...args);
	}) as typeof write;
	return {
		calls,
		restore() {
			MockKMSClient.vaultRead = read;
			MockKMSClient.vaultWrite = write;
		},
	};
}

async function deniedBody(res: Awaited<ReturnType<typeof testRequest>>) {
	expect(res.status).toBe(403);
	const raw = await res.text();
	expect(raw).not.toContain(ABSENT_SENTINEL);
	const body = JSON.parse(raw) as { code?: string; secretCount?: number; envCount?: number };
	expect(body.code).toBe("VAULT_SCOPE_DENIED");
	return body;
}

beforeAll(async () => {
	await cleanupDB();
	resetFGA();
	resetVaultStore();

	seed = await seedOrg();
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
	});
	member = await seedUser(seed.org.id, seed.roles.viewer.id);

	const keyA = generateKeyPair();
	const createdA = await seedApp(seed.org.id, {
		name: "Scope App A",
		enableSecrets: true,
		publicKey: keyA.publicKey,
		privateKey: keyA.privateKey,
	});
	appA = createdA.id;
	envA = (await seedEnvType(seed.org.id, appA, { name: "development" })).id;

	const keyB = generateKeyPair();
	const createdB = await seedApp(seed.org.id, {
		name: "Scope App B",
		enableSecrets: true,
		publicKey: keyB.publicKey,
		privateKey: keyB.privateKey,
	});
	appB = createdB.id;
	envB = (await seedEnvType(seed.org.id, appB, { name: "development" })).id;

	await MockFGAClient.writeTuples([
		{ user: `org:${seed.org.id}`, relation: "org", object: `app:${appA}` },
		{ user: `org:${seed.org.id}`, relation: "org", object: `app:${appB}` },
		{ user: `app:${appA}`, relation: "app", object: `env_type:${envA}` },
		{ user: `app:${appB}`, relation: "app", object: `env_type:${envB}` },
		{ user: `org:${seed.org.id}`, relation: "org", object: `env_type:${envA}` },
		{ user: `org:${seed.org.id}`, relation: "org", object: `env_type:${envB}` },
		{ user: `user:${member.id}`, relation: "viewer", object: `app:${appA}` },
	]);
});

afterEach(() => {
	resetVaultStore();
});

describe("vault scope denial", () => {
	test("scope B read and write do not call the vault", async () => {
		const tracker = trackVault();
		try {
			const read = await testRequest("/api/secret", {
				method: "POST",
				token: member.token,
				body: { app_id: appB, env_type_id: envB },
			});
			await deniedBody(read);

			const write = await testRequest("/api/secret/single", {
				method: "PUT",
				token: member.token,
				body: {
					key: "SCOPE_B_KEY",
					value: ABSENT_SENTINEL,
					app_id: appB,
					env_type_id: envB,
				},
			});
			await deniedBody(write);

			expect(tracker.calls.vaultRead).toBe(0);
			expect(tracker.calls.vaultWrite).toBe(0);
		} finally {
			tracker.restore();
		}
	});

	test("key check denies before the vault read", async () => {
		const tracker = trackVault();
		try {
			await expect(
				KeyValidationService.checkKeyExists({
					key: "SCOPE_B_KEY",
					app_id: appB,
					env_type_id: envB,
					org_id: seed.org.id,
					user_id: member.id,
				}),
			).rejects.toMatchObject({ statusCode: 403, code: "VAULT_SCOPE_DENIED" });
			expect(tracker.calls.vaultRead).toBe(0);
			expect(tracker.calls.vaultWrite).toBe(0);
		} finally {
			tracker.restore();
		}
	});

	test("denied secret count is not an empty project", async () => {
		const created = await testRequest("/api/secret/single", {
			method: "PUT",
			token: seed.masterUser.token,
			body: {
				key: "SCOPE_B_PRESENT",
				value: "present-on-b",
				app_id: appB,
				env_type_id: envB,
			},
		});
		expect(created.status).toBe(201);

		const masterCount = await AppService.getSecretCountByApp({
			app_id: appB,
			org_id: seed.org.id,
			user_id: seed.masterUser.id,
		});
		expect(masterCount).toBeGreaterThan(0);

		const tracker = trackVault();
		try {
			await expect(
				AppService.getSecretCountByApp({
					app_id: appB,
					org_id: seed.org.id,
					user_id: member.id,
				}),
			).rejects.toMatchObject({ statusCode: 403, code: "VAULT_SCOPE_DENIED" });

			const res = await testRequest(`/api/app/${appB}`, { token: member.token });
			const body = await deniedBody(res);
			expect(body.secretCount).toBeUndefined();
			expect(body.envCount).toBeUndefined();
			expect(tracker.calls.vaultRead).toBe(0);
			expect(tracker.calls.vaultWrite).toBe(0);
		} finally {
			tracker.restore();
		}
	});

	test("allowed app still reads", async () => {
		const created = await testRequest("/api/secret/single", {
			method: "PUT",
			token: seed.masterUser.token,
			body: {
				key: "ALLOWED_APP_KEY",
				value: "present-on-a",
				app_id: appA,
				env_type_id: envA,
			},
		});
		expect(created.status).toBe(201);

		const res = await testRequest("/api/secret", {
			method: "POST",
			token: member.token,
			body: { app_id: appA, env_type_id: envA },
		});
		expect(res.status).toBe(200);
		const rows = (await res.json()) as Array<{ key?: string }>;
		const keys = rows.map(row => row.key);
		expect(keys).toContain("ALLOWED_APP_KEY");
		expect(keys.join(",")).not.toContain(ABSENT_SENTINEL);
	});
});
