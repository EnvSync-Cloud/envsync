import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import {
	calculateJwkThumbprint,
	decodeJwt,
	exportJWK,
	generateKeyPair,
	SignJWT,
	type JWK,
	type JWTHeaderParameters,
} from "jose";

import * as identity from "@/helpers/identity";
import { OrgService } from "@/services/org.service";
import {
	TOKEN_VAULT_RESOURCE_URI,
	TOKEN_VAULT_STUB,
	scrubSecrets,
	tokenVaultExecEnabled,
	tokenVaultProcessEnabled,
} from "@/services/token-vault.contract";
import { setTokenVaultLogSink } from "@/services/token-vault.log";
import { BaseEnvSchema, config } from "@/utils/env";
import { getDB, seedApp, seedEnvType, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { MockFGAClient, setupUserOrgTuples } from "../helpers/fga";
import { testRequest, type TestResponse } from "../helpers/request";

mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: async (token: string) => {
		if (token.startsWith("test-token-")) {
			const sub = token.slice("test-token-".length);
			return { sub, iss: "http://localhost:8080", aud: "test" };
		}
		return decodeJwt(token);
	},
}));

const HASH_SCRIPT = `
const { createHash } = require("node:crypto");
const got = process.env.TV_INJECT || "";
const digest = createHash("sha256").update(got).digest("hex");
const leaked = Boolean(process.env.TOKEN_VAULT_PARENT_MARKER);
process.stdout.write(digest === process.argv[1] && got.length > 0 && !leaked ? "CHILD_SAW_VALUE" : "CHILD_MISSED");
`;

const ECHO_SCRIPT = `process.stdout.write(process.env.TV_INJECT || "");`;

const STDIN_SCRIPT = `
const { createHash } = require("node:crypto");
let data = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { data += chunk; });
process.stdin.on("end", () => {
	const digest = createHash("sha256").update(data).digest("hex");
	const leaked = Boolean(process.env.TV_INJECT || process.env.TOKEN_VAULT_PARENT_MARKER);
	process.stdout.write(digest === process.argv[1] && data.length > 0 && !leaked ? "CHILD_SAW_VALUE" : "CHILD_MISSED");
});
`;

const MARKER_SCRIPT = `require("node:fs").writeFileSync(process.argv[1], "ran");`;

const logs: string[] = [];
let previousGate: string | undefined;
let previousExec: string | undefined;
let seed: SeedOrgResult;
let managerToken: string;
let developerToken: string;
let viewerToken: string;
let appId: string;
let envTypeId: string;

function digest(value: string) {
	return createHash("sha256").update(value).digest("hex");
}

function assertAbsent(payload: unknown, secret: string) {
	const text = typeof payload === "string" ? payload : JSON.stringify(payload);
	if (secret.length > 0 && text.includes(secret)) {
		throw new Error("payload contained stored material");
	}
}

function assertMarker(actual: string, marker: string) {
	if (actual !== marker) {
		throw new Error(`expected marker length ${marker.length}, received ${actual.length}`);
	}
}

async function readBody(res: TestResponse) {
	return res.json<Record<string, any>>();
}

async function expectError(res: TestResponse, status: number, code?: string) {
	const body = await readBody(res);
	if (res.status !== status || (code && body.code !== code)) {
		throw new Error(`expected ${status} ${code ?? ""} but received ${res.status} ${body.code ?? ""}`);
	}
	return body;
}

async function orgEnabled(orgId: string) {
	const db = await getDB();
	const org = await db.selectFrom("orgs").select("metadata").where("id", "=", orgId).executeTakeFirstOrThrow();
	return org.metadata?.token_vault_enabled === true;
}

async function referenceCount(orgId: string) {
	const db = await getDB();
	const rows = await db.selectFrom("token_vault_reference").select("id").where("org_id", "=", orgId).execute();
	return rows.length;
}

async function auditRows(orgId: string, action: string) {
	const db = await getDB();
	const rows = await db
		.selectFrom("audit_log")
		.select(["action", "message", "details"])
		.where("org_id", "=", orgId)
		.where("action", "=", action)
		.execute();
	return rows.map(row => ({
		action: row.action,
		message: row.message,
		details: JSON.parse(row.details) as Record<string, unknown>,
	}));
}

async function withGate(value: string | undefined, run: () => Promise<void>) {
	const current = process.env.TOKEN_VAULT;
	if (value === undefined) delete process.env.TOKEN_VAULT;
	else process.env.TOKEN_VAULT = value;
	try {
		await run();
	} finally {
		if (current === undefined) delete process.env.TOKEN_VAULT;
		else process.env.TOKEN_VAULT = current;
	}
}

async function withExec(value: string | undefined, run: () => Promise<void>) {
	const current = process.env.TOKEN_VAULT_EXEC;
	if (value === undefined) delete process.env.TOKEN_VAULT_EXEC;
	else process.env.TOKEN_VAULT_EXEC = value;
	try {
		await run();
	} finally {
		if (current === undefined) delete process.env.TOKEN_VAULT_EXEC;
		else process.env.TOKEN_VAULT_EXEC = current;
	}
}

function mcp(token: string, body: Record<string, unknown>) {
	return testRequest("/api/token_vault/mcp", { method: "POST", token, body });
}

function toolCall(token: string, name: string, args: Record<string, unknown>) {
	return mcp(token, {
		jsonrpc: "2.0",
		id: "token-vault",
		method: "tools/call",
		params: { name, arguments: args },
	});
}

async function putEnabled(token: string, enabled: boolean) {
	return testRequest("/api/token_vault/settings", {
		method: "PUT",
		token,
		body: { enabled },
	});
}

async function putSettings(token: string, body: Record<string, unknown>) {
	return testRequest("/api/token_vault/settings", { method: "PUT", token, body });
}

async function getSettings(token: string) {
	const res = await testRequest("/api/token_vault/settings", { token });
	const body = await readBody(res);
	if (res.status !== 200) throw new Error(`settings status=${res.status} code=${body.code ?? ""}`);
	return body;
}

async function orgMeta(orgId: string) {
	const db = await getDB();
	const org = await db.selectFrom("orgs").select("metadata").where("id", "=", orgId).executeTakeFirstOrThrow();
	return (org.metadata ?? {}) as Record<string, unknown>;
}

async function referenceRow(id: string) {
	const db = await getDB();
	return db.selectFrom("token_vault_reference").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
}

async function requestCollection(token: string, args: Record<string, unknown>) {
	const res = await toolCall(token, "token_vault_request_secret", args);
	const body = await readBody(res);
	if (res.status !== 200) {
		throw new Error(`request failed status=${res.status} code=${body.code ?? ""}`);
	}
	const item = JSON.parse(body.result.content[0].text) as Record<string, unknown>;
	if (body.result.content[0].type !== "text" || JSON.stringify(body.result.structuredContent) !== JSON.stringify(item)) {
		throw new Error("token vault tool result is missing a content block");
	}
	return { body, item };
}

async function createEnvOn(targetEnvTypeId: string, key: string, value: string) {
	const res = await testRequest("/api/env/single", {
		method: "PUT",
		token: seed.masterUser.token,
		body: { key, value, app_id: appId, env_type_id: targetEnvTypeId },
	});
	const body = await readBody(res);
	if (res.status !== 201) {
		throw new Error(`env create failed status=${res.status} code=${body.code ?? ""}`);
	}
	return body;
}

async function enableFor(token: string) {
	const res = await putEnabled(token, true);
	const body = await expectError(res, 200);
	if (body.enabled !== true) throw new Error("token vault flag was not enabled");
	return body;
}

async function attach(token: string, pathPrefix?: string) {
	const res = await testRequest("/api/token_vault/attachments", {
		method: "POST",
		token,
		body: {
			app_id: appId,
			env_type_id: envTypeId,
			path_prefix: pathPrefix ?? null,
		},
	});
	const body = await readBody(res);
	if (res.status !== 201) {
		throw new Error(`attachment failed status=${res.status} code=${body.code ?? ""}`);
	}
	return body;
}

async function createEnv(key: string, value: string) {
	const res = await testRequest("/api/env/single", {
		method: "PUT",
		token: seed.masterUser.token,
		body: { key, value, app_id: appId, env_type_id: envTypeId },
	});
	const body = await readBody(res);
	if (res.status !== 201) {
		throw new Error(`env create failed status=${res.status} code=${body.code ?? ""}`);
	}
	return body;
}

async function listedReference(token: string, name: string, sessionId?: string) {
	const res = await toolCall(token, "token_vault_list", sessionId ? { session_id: sessionId } : {});
	const body = await readBody(res);
	if (res.status !== 200) {
		throw new Error(`list failed status=${res.status} code=${body.code ?? ""}`);
	}
	const parsed = JSON.parse(body.result.content[0].text) as { items: Array<Record<string, string>> };
	return { body, item: parsed.items.find(item => item.name === name) };
}

describe.serial("token vault", () => {
	beforeAll(async () => {
		previousGate = process.env.TOKEN_VAULT;
		previousExec = process.env.TOKEN_VAULT_EXEC;
		process.env.TOKEN_VAULT = "on";
		process.env.TOKEN_VAULT_EXEC = "on";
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
		const manager = await seedUser(seed.org.id, seed.roles.manager.id);
		const developer = await seedUser(seed.org.id, seed.roles.developer.id);
		const viewer = await seedUser(seed.org.id, seed.roles.viewer.id);
		managerToken = manager.token;
		developerToken = developer.token;
		viewerToken = viewer.token;
		setupUserOrgTuples(manager.id, seed.org.id, { can_view: true, can_edit: true, have_api_access: true });
		setupUserOrgTuples(developer.id, seed.org.id, { can_view: true, can_edit: true });
		setupUserOrgTuples(viewer.id, seed.org.id, { can_view: true });

		const app = await seedApp(seed.org.id);
		appId = app.id;
		const envType = await seedEnvType(seed.org.id, appId);
		envTypeId = envType.id;
		await MockFGAClient.writeTuples([
			{ user: `app:${appId}`, relation: "app", object: `env_type:${envTypeId}` },
			{ user: `org:${seed.org.id}`, relation: "org", object: `env_type:${envTypeId}` },
			{ user: `org:${seed.org.id}`, relation: "org", object: `app:${appId}` },
		]);
	}, 120000);

	afterAll(() => {
		if (previousGate === undefined) delete process.env.TOKEN_VAULT;
		else process.env.TOKEN_VAULT = previousGate;
		if (previousExec === undefined) delete process.env.TOKEN_VAULT_EXEC;
		else process.env.TOKEN_VAULT_EXEC = previousExec;
		setTokenVaultLogSink(null);
	});

	beforeEach(() => {
		logs.length = 0;
		setTokenVaultLogSink(line => {
			logs.push(line);
		});
	});

	afterEach(() => {
		setTokenVaultLogSink(null);
	});

	test("process gate stays off unless it is on, true, or 1", () => {
		expect(tokenVaultProcessEnabled({})).toBe(false);
		expect(tokenVaultProcessEnabled({ TOKEN_VAULT: "" })).toBe(false);
		expect(tokenVaultProcessEnabled({ TOKEN_VAULT: "off" })).toBe(false);
		expect(tokenVaultProcessEnabled({ TOKEN_VAULT: "yes" })).toBe(false);
		expect(tokenVaultProcessEnabled({ TOKEN_VAULT: "on" })).toBe(true);
		expect(tokenVaultProcessEnabled({ TOKEN_VAULT: " TRUE " })).toBe(true);
		expect(tokenVaultProcessEnabled({ TOKEN_VAULT: "1" })).toBe(true);
		expect(tokenVaultExecEnabled({})).toBe(false);
		expect(tokenVaultExecEnabled({ TOKEN_VAULT: "on" })).toBe(false);
		expect(tokenVaultExecEnabled({ TOKEN_VAULT_EXEC: "on" })).toBe(true);
		expect(tokenVaultExecEnabled({ TOKEN_VAULT_EXEC: " TRUE " })).toBe(true);
		expect(tokenVaultExecEnabled({ TOKEN_VAULT_EXEC: "1" })).toBe(true);
		expect(BaseEnvSchema.shape.TOKEN_VAULT).toBeDefined();
		expect(BaseEnvSchema.shape.TOKEN_VAULT_EXEC).toBeDefined();
		expect(BaseEnvSchema.shape.TOKEN_VAULT_REQUIRE_SCOPE).toBeDefined();
		expect(scrubSecrets("alpha-secret-tail", ["alpha-secret-tail"])).toBe(TOKEN_VAULT_STUB);

		const service = readFileSync(join(import.meta.dir, "../../src/services/token-vault.service.ts"), "utf8");
		const exec = readFileSync(join(import.meta.dir, "../../src/services/token-vault.exec.ts"), "utf8");
		const execStart = service.indexOf("public static async execReference");
		const gateAt = service.indexOf("tokenVaultExecEnabled(", execStart);
		const resolveAt = service.indexOf("resolveValue(", execStart);
		expect(execStart).toBeGreaterThan(-1);
		expect(gateAt).toBeGreaterThan(execStart);
		expect(resolveAt).toBeGreaterThan(gateAt);
		expect(exec.indexOf("spawn(")).toBeGreaterThan(exec.indexOf("tokenVaultExecEnabled("));
	});

	test("vault calls use the existing vault session helper", () => {
		const root = join(import.meta.dir, "../../src");
		const service = readFileSync(join(root, "services/token-vault.service.ts"), "utf8");
		const exec = readFileSync(join(root, "services/token-vault.exec.ts"), "utf8");
		const route = readFileSync(join(root, "routes/token_vault.route.ts"), "utf8");
		expect(service.includes("getVaultSessionToken")).toBe(true);
		expect(service.includes("createSessionByCert")).toBe(false);
		expect(service.includes("createSessionManaged")).toBe(false);
		expect(exec.includes("...process.env")).toBe(false);
		expect(route.includes("dpop")).toBe(false);
	});

	test("a new org is off and tools are rejected until an admin enables it", async () => {
		const fixture = `fixture-${randomUUID()}`;
		const settings = await testRequest("/api/token_vault/settings", { token: seed.masterUser.token });
		const flags = await readBody(settings);
		expect(settings.status).toBe(200);
		expect(flags.org_enabled).toBe(false);
		expect(flags.enabled).toBe(false);
		expect(flags.auto_approve_non_protected).toBe(true);
		expect(flags.protected_requires_approval).toBe(true);
		expect(await orgEnabled(seed.org.id)).toBe(false);

		const listed = await toolCall(seed.masterUser.token, "token_vault_list", {});
		const listedBody = await expectError(listed, 403, "TOKEN_VAULT_DISABLED");
		const attached = await testRequest("/api/token_vault/attachments", {
			method: "POST",
			token: seed.masterUser.token,
			body: { app_id: appId, env_type_id: envTypeId },
		});
		const attachedBody = await expectError(attached, 403, "TOKEN_VAULT_DISABLED");
		assertAbsent([listedBody, attachedBody, logs], fixture);

		const manager = await putEnabled(managerToken, true);
		const managerBody = await expectError(manager, 403, "TOKEN_VAULT_FORBIDDEN");
		const developer = await putEnabled(developerToken, true);
		const developerBody = await expectError(developer, 403, "TOKEN_VAULT_FORBIDDEN");
		const viewer = await putEnabled(viewerToken, true);
		const viewerBody = await expectError(viewer, 403, "TOKEN_VAULT_FORBIDDEN");
		expect(await orgEnabled(seed.org.id)).toBe(false);
		assertAbsent([managerBody, developerBody, viewerBody, logs], fixture);

		await withGate(undefined, async () => {
			const blocked = await putEnabled(seed.masterUser.token, true);
			const blockedBody = await expectError(blocked, 403, "TOKEN_VAULT_DISABLED");
			assertAbsent(blockedBody, fixture);
			expect(await orgEnabled(seed.org.id)).toBe(false);
		});

		const enabled = await enableFor(seed.masterUser.token);
		expect(enabled.org_enabled).toBe(true);
		expect(enabled.auto_approve_non_protected).toBe(true);
		expect(enabled.protected_requires_approval).toBe(true);
		expect(Object.keys(enabled).sort()).toEqual([
			"auto_approve_non_protected",
			"enabled",
			"org_enabled",
			"process_enabled",
			"protected_requires_approval",
		]);
		const toggles = await auditRows(seed.org.id, "token_vault_toggled");
		expect(toggles.length).toBeGreaterThan(0);
		expect(toggles.at(-1)?.details.enabled).toBe(true);
		assertAbsent([enabled, toggles, logs], fixture);

		const managerAgain = await putEnabled(managerToken, false);
		const managerAgainBody = await expectError(managerAgain, 403, "TOKEN_VAULT_FORBIDDEN");
		expect(await orgEnabled(seed.org.id)).toBe(true);
		assertAbsent(managerAgainBody, fixture);

		await withGate("off", async () => {
			const hidden = await toolCall(seed.masterUser.token, "token_vault_list", {});
			const hiddenBody = await expectError(hidden, 403, "TOKEN_VAULT_DISABLED");
			const keep = await putEnabled(seed.masterUser.token, false);
			const keepBody = await expectError(keep, 403, "TOKEN_VAULT_DISABLED");
			assertAbsent([hiddenBody, keepBody, logs], fixture);
		});
		expect(await orgEnabled(seed.org.id)).toBe(true);
	});

	test("managers can attach a scope and lower roles cannot", async () => {
		const viewerAttach = await testRequest("/api/token_vault/attachments", {
			method: "POST",
			token: viewerToken,
			body: { app_id: appId, env_type_id: envTypeId },
		});
		await expectError(viewerAttach, 403, "TOKEN_VAULT_FORBIDDEN");
		const developerAttach = await testRequest("/api/token_vault/attachments", {
			method: "POST",
			token: developerToken,
			body: { app_id: appId, env_type_id: envTypeId },
		});
		await expectError(developerAttach, 403, "TOKEN_VAULT_FORBIDDEN");

		const created = await attach(managerToken, "/db");
		expect(created.path_prefix).toBe("/db");
		const rows = await auditRows(seed.org.id, "token_vault_attachment_changed");
		expect(rows.some(row => row.details.attachment_id === created.id && row.details.path_prefix === "/db")).toBe(true);
		assertAbsent([created, rows, logs], `fixture-${randomUUID()}`);
	});

	test("standing references inject into the child and stay off the model payload", async () => {
		const fixture = `fixture-${randomUUID()}`;
		const key = `TV_${randomUUID().slice(0, 8).toUpperCase()}`;
		await attach(seed.masterUser.token, "/");
		await createEnv(key, fixture);

		const human = await testRequest(`/api/env/i/${key}`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { app_id: appId, env_type_id: envTypeId },
		});
		const humanBody = await readBody(human);
		if (human.status !== 200 || digest(String(humanBody.value ?? "")) !== digest(fixture)) {
			throw new Error(`human env read failed status=${human.status}`);
		}

		const { body: listedBody, item } = await listedReference(seed.masterUser.token, key);
		if (!item?.reference) throw new Error("standing reference was not listed");
		expect(item.stub).toBe(TOKEN_VAULT_STUB);
		expect(item.reference).not.toBe(key);
		assertAbsent([listedBody, item, logs], fixture);

		const resource = await mcp(seed.masterUser.token, {
			jsonrpc: "2.0",
			id: 2,
			method: "resources/read",
			params: { uri: TOKEN_VAULT_RESOURCE_URI },
		});
		const resourceBody = await readBody(resource);
		const text = String(resourceBody.result?.contents?.[0]?.text ?? "");
		expect(resource.status).toBe(200);
		const lowered = text.toLowerCase();
		for (const phrase of ["echo", "captur", "display", "variables", "files", "logs", "pass-through only", "reference", "piped", "not a value"]) {
			expect(lowered.includes(phrase)).toBe(true);
		}
		expect(text.includes("token_vault_exec")).toBe(true);
		expect(text.includes("envsync broker --access")).toBe(true);
		expect(text.includes("envsync token-vault exec")).toBe(false);
		assertAbsent(resourceBody, fixture);

		process.env.TOKEN_VAULT_PARENT_MARKER = "parent-only";
		try {
			const ran = await toolCall(seed.masterUser.token, "token_vault_exec", {
				reference: item.reference,
				command: [process.execPath, "-e", HASH_SCRIPT, digest(fixture)],
				env_name: "TV_INJECT",
			});
			const ranBody = await readBody(ran);
			if (ran.status !== 200) throw new Error(`exec failed status=${ran.status} code=${ranBody.code ?? ""}`);
			const parsed = JSON.parse(ranBody.result.content[0].text);
			assertMarker(parsed.stdout, "CHILD_SAW_VALUE");
			expect(parsed.stub).toBe(TOKEN_VAULT_STUB);
			expect(parsed.reference).toBe(item.reference);
			assertAbsent([ranBody, parsed, logs], fixture);

			const echoed = await toolCall(seed.masterUser.token, "token_vault_exec", {
				reference: item.reference,
				command: [process.execPath, "-e", ECHO_SCRIPT],
				env_name: "TV_INJECT",
			});
			const echoedBody = await readBody(echoed);
			const echoedParsed = JSON.parse(echoedBody.result.content[0].text);
			assertMarker(echoedParsed.stdout, TOKEN_VAULT_STUB);
			assertAbsent([echoedBody, echoedParsed, logs], fixture);

			const piped = await toolCall(seed.masterUser.token, "token_vault_exec", {
				reference: item.reference,
				command: [process.execPath, "-e", STDIN_SCRIPT, digest(fixture)],
				env_name: "TV_INJECT",
				stdin: true,
			});
			const pipedBody = await readBody(piped);
			const pipedParsed = JSON.parse(pipedBody.result.content[0].text);
			assertMarker(pipedParsed.stdout, "CHILD_SAW_VALUE");
			assertAbsent([pipedBody, pipedParsed, logs], fixture);
		} finally {
			delete process.env.TOKEN_VAULT_PARENT_MARKER;
		}

		const missing = await toolCall(seed.masterUser.token, "token_vault_exec", {
			reference: randomUUID(),
			command: [process.execPath, "-e", "process.exit(0)"],
			env_name: "TV_INJECT",
		});
		const missingBody = await expectError(missing, 404, "NOT_FOUND");
		const refused = await toolCall(seed.masterUser.token, "token_vault_exec", {
			reference: item.reference,
			command: [process.execPath, "-e", "process.exit(0)", fixture],
			env_name: "TV_INJECT",
		});
		const refusedBody = await expectError(refused, 422, "TOKEN_VAULT_EXEC_REFUSED");
		const failed = await toolCall(seed.masterUser.token, "token_vault_exec", {
			reference: item.reference,
			command: ["/tmp/envsync-missing-token-vault-bin"],
			env_name: "TV_INJECT",
		});
		const failedBody = await expectError(failed, 422, "TOKEN_VAULT_EXEC_FAILED");
		assertAbsent([missingBody, refusedBody, failedBody, logs], fixture);

		const other = await seedOrg();
		setupUserOrgTuples(other.masterUser.id, other.org.id, { is_master: true, is_admin: true, can_view: true, can_edit: true });
		await enableFor(other.masterUser.token);
		const cross = await toolCall(other.masterUser.token, "token_vault_exec", {
			reference: item.reference,
			command: [process.execPath, "-e", HASH_SCRIPT, digest(fixture)],
			env_name: "TV_INJECT",
		});
		const crossBody = await expectError(cross, 403, "TOKEN_VAULT_CROSS_TENANT");
		assertAbsent([crossBody, logs], fixture);

		const standingWrite = await testRequest(`/api/token_vault/collections/${item.reference}`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { value: fixture },
		});
		const standingBody = await expectError(standingWrite, 422, "TOKEN_VAULT_STANDING_WRITE_DENIED");
		assertAbsent([standingBody, logs], fixture);
	});

	test("exec stays off unless TOKEN_VAULT_EXEC is on", async () => {
		const fixture = `fixture-${randomUUID()}`;
		const key = `TV_${randomUUID().slice(0, 8).toUpperCase()}`;
		await enableFor(seed.masterUser.token);
		await attach(seed.masterUser.token, "/");
		await createEnv(key, fixture);
		const { item } = await listedReference(seed.masterUser.token, key);
		if (!item?.reference) throw new Error("standing reference was not listed");

		const marker = join(tmpdir(), `envsync-no-exec-${randomUUID()}`);
		try {
			await withGate("on", async () => {
				await withExec(undefined, async () => {
					expect(tokenVaultProcessEnabled()).toBe(true);
					expect(tokenVaultExecEnabled()).toBe(false);
					const names = await toolNames(seed.masterUser.token);
					expect(names).toContain("token_vault_list");
					expect(names).toContain("token_vault_read");
					expect(names).toContain("token_vault_request_secret");
					expect(names).not.toContain("token_vault_exec");

					const listed = await toolCall(seed.masterUser.token, "token_vault_list", {});
					if (listed.status !== 200) throw new Error(`list failed status=${listed.status}`);

					const blocked = await toolCall(seed.masterUser.token, "token_vault_exec", {
						reference: item.reference,
						command: [process.execPath, "-e", MARKER_SCRIPT, marker],
						env_name: "TV_INJECT",
					});
					const blockedBody = await expectError(blocked, 403, "TOKEN_VAULT_EXEC_DISABLED");
					expect(existsSync(marker)).toBe(false);
					assertAbsent([blockedBody, logs], fixture);
				});
			});

			await withGate("on", async () => {
				await withExec("on", async () => {
					expect(tokenVaultExecEnabled()).toBe(true);
					const refused = await toolCall(seed.masterUser.token, "token_vault_exec", {
						reference: item.reference,
						command: [process.execPath, "-e", MARKER_SCRIPT, marker, fixture],
						env_name: "TV_INJECT",
					});
					const refusedBody = await expectError(refused, 422, "TOKEN_VAULT_EXEC_REFUSED");
					expect(existsSync(marker)).toBe(false);
					assertAbsent([refusedBody, logs], fixture);
				});
			});
		} finally {
			rmSync(marker, { force: true });
		}
	});

	test("api keys and service tokens cannot call token vault", async () => {
		const fixture = `fixture-${randomUUID()}`;
		const apiKeyRes = await testRequest("/api/api_key", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: "vault-check", description: "vault-check" },
		});
		const apiKeyBody = await readBody(apiKeyRes);
		if (apiKeyRes.status !== 201 || typeof apiKeyBody.key !== "string" || apiKeyBody.key.length < 8) {
			throw new Error(`api key was not issued status=${apiKeyRes.status}`);
		}
		const deniedKey = await testRequest("/api/token_vault/settings", { apiKey: apiKeyBody.key });
		const deniedKeyBody = await expectError(deniedKey, 403, "TOKEN_VAULT_PRINCIPAL_DENIED");

		const serviceRes = await testRequest("/api/service_token", {
			method: "POST",
			token: seed.masterUser.token,
			body: {
				name: "vault-check",
				app_id: appId,
				scopes: [{ env_type_id: envTypeId, path: "/" }],
				expires_in_days: 30,
			},
		});
		const serviceBody = await readBody(serviceRes);
		if (serviceRes.status !== 201 || typeof serviceBody.token !== "string" || serviceBody.token.length < 8) {
			throw new Error(`service token was not issued status=${serviceRes.status}`);
		}
		const deniedService = await testRequest("/api/token_vault/mcp", {
			method: "POST",
			token: serviceBody.token,
			body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
		});
		const deniedServiceBody = await readBody(deniedService);
		if (deniedService.status !== 403) {
			throw new Error(`service token status=${deniedService.status}`);
		}
		assertAbsent([deniedKeyBody, deniedServiceBody, logs], fixture);
	});

	test("session and requested items are collected outside chat and are not readable", async () => {
		const fixture = `fixture-${randomUUID()}`;
		const sessionId = randomUUID();
		const name = `session-${randomUUID().slice(0, 8)}`;
		const before = await referenceCount(seed.org.id);

		const rejected = await toolCall(seed.masterUser.token, "token_vault_request_secret", {
			name,
			session_id: sessionId,
			value: fixture,
		});
		const rejectedBody = await expectError(rejected, 422, "TOKEN_VAULT_VALUE_REJECTED");
		expect(await referenceCount(seed.org.id)).toBe(before);
		assertAbsent([rejectedBody, logs], fixture);

		const requested = await toolCall(seed.masterUser.token, "token_vault_request_secret", {
			name,
			session_id: sessionId,
		});
		const requestedBody = await readBody(requested);
		if (requested.status !== 200) {
			throw new Error(`request failed status=${requested.status} code=${requestedBody.code ?? ""}`);
		}
		const requestedItem = JSON.parse(requestedBody.result.content[0].text) as Record<string, string>;
		expect(requestedItem.status).toBe("pending_collection");
		expect(requestedItem.stub).toBe(TOKEN_VAULT_STUB);
		expect(requestedItem.reference.includes(fixture)).toBe(false);
		assertAbsent([requestedBody, requestedItem, logs], fixture);

		const early = await toolCall(seed.masterUser.token, "token_vault_exec", {
			reference: requestedItem.reference,
			command: [process.execPath, "-e", "process.exit(0)"],
			env_name: "TV_INJECT",
		});
		const earlyBody = await expectError(early, 422, "TOKEN_VAULT_NOT_READY");
		assertAbsent(earlyBody, fixture);

		const stored = await testRequest(`/api/token_vault/collections/${requestedItem.reference}`, {
			method: "POST",
			token: managerToken,
			body: { value: fixture },
		});
		const storedBody = await readBody(stored);
		if (stored.status !== 200) throw new Error(`collection failed status=${stored.status} code=${storedBody.code ?? ""}`);
		expect(storedBody.reference).toBe(requestedItem.reference);
		expect(storedBody.status).toBe("active");
		expect(storedBody.stub).toBe(TOKEN_VAULT_STUB);
		expect(storedBody.value).toBeUndefined();
		const collectionAudit = await auditRows(seed.org.id, "token_vault_collection_stored");
		expect(collectionAudit.some(row => row.details.reference_id === requestedItem.reference && row.details.kind === "llm_request")).toBe(true);
		assertAbsent([storedBody, collectionAudit, logs], fixture);

		const again = await testRequest(`/api/token_vault/collections/${requestedItem.reference}`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { value: fixture },
		});
		const againBody = await expectError(again, 409, "TOKEN_VAULT_WRITE_ONCE");
		assertAbsent(againBody, fixture);

		const readBack = await testRequest(`/api/token_vault/references/${requestedItem.reference}`, {
			token: seed.masterUser.token,
		});
		const readBodyJson = await readBody(readBack);
		const mcpRead = await toolCall(seed.masterUser.token, "token_vault_read", { reference: requestedItem.reference });
		const mcpReadBody = await readBody(mcpRead);
		const { body: sessionList } = await listedReference(seed.masterUser.token, name, sessionId);
		const { body: unscopedList } = await listedReference(seed.masterUser.token, name);
		expect(readBack.status).toBe(200);
		expect(readBodyJson.stub).toBe(TOKEN_VAULT_STUB);
		expect(readBodyJson.value).toBeUndefined();
		assertAbsent([readBodyJson, mcpReadBody, sessionList, unscopedList, logs], fixture);
		const scoped = JSON.parse(sessionList.result.content[0].text).items as Array<Record<string, string>>;
		const unscoped = JSON.parse(unscopedList.result.content[0].text).items as Array<Record<string, string>>;
		expect(scoped.some(item => item.reference === requestedItem.reference && item.stub === TOKEN_VAULT_STUB)).toBe(true);
		expect(unscoped.some(item => item.reference === requestedItem.reference)).toBe(false);

		const sessionFixture = `fixture-${randomUUID()}`;
		const sessionName = `once-${randomUUID().slice(0, 8)}`;
		const direct = await testRequest("/api/token_vault/sessions", {
			method: "POST",
			token: seed.masterUser.token,
			body: { name: sessionName, session_id: sessionId, value: sessionFixture },
		});
		const directBody = await readBody(direct);
		if (direct.status !== 201) throw new Error(`session store failed status=${direct.status} code=${directBody.code ?? ""}`);
		expect(directBody.stub).toBe(TOKEN_VAULT_STUB);
		expect(directBody.value).toBeUndefined();
		assertAbsent([directBody, logs], sessionFixture);

		process.env.TOKEN_VAULT_PARENT_MARKER = "parent-only";
		try {
			const ran = await toolCall(seed.masterUser.token, "token_vault_exec", {
				reference: directBody.reference,
				command: [process.execPath, "-e", HASH_SCRIPT, digest(sessionFixture)],
				env_name: "TV_INJECT",
			});
			const ranBody = await readBody(ran);
			if (ran.status !== 200) throw new Error(`session exec failed status=${ran.status} code=${ranBody.code ?? ""}`);
			const parsed = JSON.parse(ranBody.result.content[0].text);
			assertMarker(parsed.stdout, "CHILD_SAW_VALUE");
			assertAbsent([ranBody, parsed, logs], sessionFixture);
		} finally {
			delete process.env.TOKEN_VAULT_PARENT_MARKER;
		}

		const writerRead = await toolCall(seed.masterUser.token, "token_vault_read", { reference: directBody.reference });
		const writerBody = await readBody(writerRead);
		assertAbsent(writerBody, sessionFixture);
		expect(JSON.parse(writerBody.result.content[0].text).stub).toBe(TOKEN_VAULT_STUB);
	});

	test("an approved cli device injects by reference and stays off the model payload", async () => {
		const fixture = `fixture-${randomUUID()}`;
		const key = `TV_${randomUUID().slice(0, 8).toUpperCase()}`;
		await enableFor(seed.masterUser.token);
		await attach(seed.masterUser.token, "/");
		await createEnv(key, fixture);

		const session = await cliSession(seed);
		const registered = await registerCli(session);
		if (registered.status !== 200 || registered.body.registered !== true || registered.body.pending === true) {
			throw new Error(`cli registration failed status=${registered.status}`);
		}

		const listed = await cliTool(session, "token_vault_list", {});
		const listedBody = await readBody(listed.res);
		if (listed.res.status !== 200) {
			throw new Error(`cli list failed status=${listed.res.status} code=${listedBody.code ?? ""}`);
		}
		const items = JSON.parse(listedBody.result.content[0].text).items as Array<Record<string, string>>;
		const item = items.find(row => row.name === key);
		if (!item?.reference) throw new Error("standing reference was not listed for the cli");
		expect(item.stub).toBe(TOKEN_VAULT_STUB);
		assertAbsent([listedBody, item, logs], fixture);

		const rejected = await cliTool(session, "token_vault_request_secret", {
			name: `ask-${randomUUID().slice(0, 8)}`,
			session_id: randomUUID(),
			value: fixture,
		});
		const rejectedBody = await expectError(rejected.res, 422, "TOKEN_VAULT_VALUE_REJECTED");
		assertAbsent([rejectedBody, logs], fixture);

		process.env.TOKEN_VAULT_PARENT_MARKER = "parent-only";
		try {
			const ran = await cliTool(session, "token_vault_exec", {
				reference: item.reference,
				command: [process.execPath, "-e", HASH_SCRIPT, digest(fixture)],
				env_name: "TV_INJECT",
			});
			const ranBody = await readBody(ran.res);
			if (ran.res.status !== 200) {
				throw new Error(`cli exec failed status=${ran.res.status} code=${ranBody.code ?? ""}`);
			}
			const parsed = JSON.parse(ranBody.result.content[0].text);
			assertMarker(parsed.stdout, "CHILD_SAW_VALUE");
			expect(parsed.stub).toBe(TOKEN_VAULT_STUB);
			expect(parsed.reference).toBe(item.reference);
			assertAbsent([ranBody, parsed, logs], fixture);
		} finally {
			delete process.env.TOKEN_VAULT_PARENT_MARKER;
		}

		const other = await seedOrg();
		setupUserOrgTuples(other.masterUser.id, other.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		await enableFor(other.masterUser.token);
		const otherSession = await cliSession(other);
		const otherRegistered = await registerCli(otherSession);
		if (otherRegistered.status !== 200) throw new Error(`other cli registration failed status=${otherRegistered.status}`);
		const cross = await cliTool(otherSession, "token_vault_exec", {
			reference: item.reference,
			command: [process.execPath, "-e", HASH_SCRIPT, digest(fixture)],
			env_name: "TV_INJECT",
		});
		const crossBody = await expectError(cross.res, 403, "TOKEN_VAULT_CROSS_TENANT");
		assertAbsent([crossBody, logs], fixture);
	});

	test("a pending cli stays out until the dashboard approves the device", async () => {
		const fixture = `fixture-${randomUUID()}`;
		await enableFor(seed.masterUser.token);
		const previousFlag = config.ENFORCE_BETA_DEVICE;
		const previousMetadata = await orgMetadata(seed.org.id);
		try {
			config.ENFORCE_BETA_DEVICE = true;
			await OrgService.updateOrg(seed.org.id, {
				metadata: {
					...previousMetadata,
					token_vault_enabled: true,
					enforce_beta_device: true,
					cli_devices_require_approval: true,
				},
			});

			const session = await cliSession(seed);
			const registered = await registerCli(session);
			if (registered.status !== 200 || registered.body.pending !== true) {
				throw new Error(`pending registration failed status=${registered.status}`);
			}
			const row = await deviceByThumbprint(session.jkt);
			if (!row?.id || row.approval_status !== "pending") throw new Error("pending device row was not stored");

			const blocked = await cliTool(session, "token_vault_list", {});
			const blockedBody = await expectError(blocked.res, 401, "DPOP_DEVICE_PENDING");
			assertAbsent([blockedBody, logs], fixture);

			await OrgService.updateOrg(seed.org.id, {
				metadata: {
					...previousMetadata,
					token_vault_enabled: true,
					cli_devices_require_approval: false,
				},
			});
			const vaultDenied = await cliTool(session, "token_vault_list", {});
			const vaultDeniedBody = await expectError(vaultDenied.res, 403, "TOKEN_VAULT_PRINCIPAL_DENIED");
			assertAbsent([vaultDeniedBody, logs], fixture);

			await OrgService.updateOrg(seed.org.id, {
				metadata: {
					...previousMetadata,
					token_vault_enabled: true,
					cli_devices_require_approval: true,
				},
			});
			const approved = await testRequest(`/api/auth/sessions/${row.id}/approve`, {
				method: "POST",
				token: seed.masterUser.token,
			});
			const approvedBody = await readBody(approved);
			if (approved.status !== 200 || approvedBody.approval_status !== "active") {
				throw new Error(`approve failed status=${approved.status} code=${approvedBody.code ?? ""}`);
			}

			const allowed = await cliTool(session, "token_vault_list", {});
			const allowedBody = await readBody(allowed.res);
			if (allowed.res.status !== 200) {
				throw new Error(`approved cli list failed status=${allowed.res.status} code=${allowedBody.code ?? ""}`);
			}
			const parsed = JSON.parse(allowedBody.result.content[0].text) as { items: Array<Record<string, string>> };
			expect(Array.isArray(parsed.items)).toBe(true);
			for (const item of parsed.items) {
				expect(item.stub).toBe(TOKEN_VAULT_STUB);
				expect(item.value).toBeUndefined();
			}
			assertAbsent([allowedBody, parsed, logs], fixture);
		} finally {
			config.ENFORCE_BETA_DEVICE = previousFlag;
			await OrgService.updateOrg(seed.org.id, { metadata: previousMetadata });
		}
	});

	test("approval policy auto-approves only non-protected requests that already have material", async () => {
		const fixture = `fixture-${randomUUID()}`;
		const key = `TV_${randomUUID().slice(0, 8).toUpperCase()}`;
		const missingName = `TV_${randomUUID().slice(0, 8).toUpperCase()}`;
		const sessionId = randomUUID();

		const initial = await getSettings(seed.masterUser.token);
		expect(initial.auto_approve_non_protected).toBe(true);
		expect(initial.protected_requires_approval).toBe(true);
		expect(initial.org_enabled).toBe(true);
		expect(initial.enabled).toBe(true);
		const initialMeta = await orgMeta(seed.org.id);
		expect(initialMeta.token_vault_auto_approve_non_protected).toBeUndefined();
		expect(initialMeta.protected_requires_approval).toBeUndefined();

		await createEnv(key, fixture);
		const approved = await requestCollection(seed.masterUser.token, {
			name: key,
			session_id: sessionId,
			app_id: appId,
			env_type_id: envTypeId,
		});
		expect(approved.item.status).toBe("active");
		expect(approved.item.kind).toBe("llm_request");
		expect(approved.item.stub).toBe(TOKEN_VAULT_STUB);
		expect(approved.item.value).toBeUndefined();
		const approvedRow = await referenceRow(String(approved.item.reference));
		expect(approvedRow.status).toBe("active");
		expect(approvedRow.app_id).toBe(appId);
		expect(approvedRow.env_type_id).toBe(envTypeId);
		expect(approvedRow.env_key).toBe(key);
		expect(approvedRow.kind).toBe("llm_request");
		assertAbsent([approved.body, approved.item, logs], fixture);

		const writeOnce = await testRequest(`/api/token_vault/collections/${approved.item.reference}`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { value: fixture },
		});
		const writeOnceBody = await expectError(writeOnce, 409, "TOKEN_VAULT_WRITE_ONCE");
		assertAbsent(writeOnceBody, fixture);

		process.env.TOKEN_VAULT_PARENT_MARKER = "parent-only";
		try {
			const ran = await toolCall(seed.masterUser.token, "token_vault_exec", {
				reference: approved.item.reference,
				command: [process.execPath, "-e", HASH_SCRIPT, digest(fixture)],
				env_name: "TV_INJECT",
			});
			const ranBody = await readBody(ran);
			if (ran.status !== 200) throw new Error(`auto-approve exec failed status=${ran.status} code=${ranBody.code ?? ""}`);
			const parsed = JSON.parse(ranBody.result.content[0].text);
			assertMarker(parsed.stdout, "CHILD_SAW_VALUE");
			expect(parsed.stub).toBe(TOKEN_VAULT_STUB);
			assertAbsent([ranBody, parsed, logs], fixture);
		} finally {
			delete process.env.TOKEN_VAULT_PARENT_MARKER;
		}

		const missing = await requestCollection(seed.masterUser.token, {
			name: missingName,
			session_id: sessionId,
			app_id: appId,
			env_type_id: envTypeId,
		});
		expect(missing.item.status).toBe("pending_collection");
		expect(missing.item.stub).toBe(TOKEN_VAULT_STUB);
		expect(missing.item.value).toBeUndefined();
		const missingRow = await referenceRow(String(missing.item.reference));
		expect(missingRow.status).toBe("pending_collection");
		expect(missingRow.app_id).toBe(appId);
		expect(missingRow.env_type_id).toBe(envTypeId);
		expect(missingRow.env_key).toBeNull();
		assertAbsent([missing.body, missing.item, logs], fixture);

		const unclassified = await requestCollection(seed.masterUser.token, {
			name: key,
			session_id: sessionId,
			app_id: appId,
		});
		expect(unclassified.item.status).toBe("pending_collection");
		const unclassifiedRow = await referenceRow(String(unclassified.item.reference));
		expect(unclassifiedRow.status).toBe("pending_collection");
		expect(unclassifiedRow.app_id).toBe(appId);
		expect(unclassifiedRow.env_type_id).toBeNull();
		expect(unclassifiedRow.env_key).toBeNull();
		assertAbsent([unclassified.body, unclassified.item, logs], fixture);

		const disabledPolicy = await putSettings(seed.masterUser.token, { auto_approve_non_protected: false });
		const disabledPolicyBody = await readBody(disabledPolicy);
		expect(disabledPolicy.status).toBe(200);
		expect(disabledPolicyBody.auto_approve_non_protected).toBe(false);
		expect(disabledPolicyBody.org_enabled).toBe(true);
		expect(disabledPolicyBody.enabled).toBe(true);
		expect(disabledPolicyBody.process_enabled).toBe(true);
		expect(disabledPolicyBody.protected_requires_approval).toBe(true);
		expect(await orgEnabled(seed.org.id)).toBe(true);

		const held = await requestCollection(seed.masterUser.token, {
			name: key,
			session_id: sessionId,
			app_id: appId,
			env_type_id: envTypeId,
		});
		expect(held.item.status).toBe("pending_collection");
		const heldRow = await referenceRow(String(held.item.reference));
		expect(heldRow.status).toBe("pending_collection");
		expect(heldRow.env_key).toBeNull();
		assertAbsent([held.body, held.item, logs], fixture);

		const enabledOnly = await putEnabled(seed.masterUser.token, true);
		const enabledOnlyBody = await readBody(enabledOnly);
		expect(enabledOnly.status).toBe(200);
		expect(enabledOnlyBody.auto_approve_non_protected).toBe(false);
		expect(enabledOnlyBody.org_enabled).toBe(true);
		expect(enabledOnlyBody.enabled).toBe(true);
		expect(await orgEnabled(seed.org.id)).toBe(true);

		await withGate("off", async () => {
			const blocked = await putEnabled(seed.masterUser.token, false);
			await expectError(blocked, 403, "TOKEN_VAULT_DISABLED");
			const duringGate = await putSettings(seed.masterUser.token, { auto_approve_non_protected: false });
			const duringGateBody = await readBody(duringGate);
			expect(duringGate.status).toBe(200);
			expect(duringGateBody.org_enabled).toBe(true);
			expect(duringGateBody.process_enabled).toBe(false);
			expect(duringGateBody.enabled).toBe(false);
			expect(duringGateBody.auto_approve_non_protected).toBe(false);
		});
		expect(await orgEnabled(seed.org.id)).toBe(true);
		const afterGate = await getSettings(seed.masterUser.token);
		expect(afterGate.process_enabled).toBe(true);
		expect(afterGate.enabled).toBe(true);
		expect(afterGate.org_enabled).toBe(true);
		expect(afterGate.auto_approve_non_protected).toBe(false);

		const managerPolicy = await putSettings(managerToken, { auto_approve_non_protected: true });
		const managerPolicyBody = await readBody(managerPolicy);
		expect(managerPolicy.status).toBe(200);
		expect(managerPolicyBody.auto_approve_non_protected).toBe(true);
		expect(managerPolicyBody.org_enabled).toBe(true);
		const managerToggle = await putEnabled(managerToken, false);
		await expectError(managerToggle, 403, "TOKEN_VAULT_FORBIDDEN");
		expect(await orgEnabled(seed.org.id)).toBe(true);

		const combined = await putSettings(managerToken, {
			enabled: false,
			auto_approve_non_protected: false,
		});
		await expectError(combined, 403, "TOKEN_VAULT_FORBIDDEN");
		const afterCombined = await getSettings(seed.masterUser.token);
		expect(afterCombined.auto_approve_non_protected).toBe(true);
		expect(afterCombined.org_enabled).toBe(true);
		expect(await orgEnabled(seed.org.id)).toBe(true);

		const denied = await putSettings(developerToken, { auto_approve_non_protected: false });
		await expectError(denied, 403, "TOKEN_VAULT_FORBIDDEN");
		const afterDenied = await getSettings(seed.masterUser.token);
		expect(afterDenied.auto_approve_non_protected).toBe(true);
		expect((await orgMeta(seed.org.id)).token_vault_auto_approve_non_protected).toBe(true);

		const protectedType = await seedEnvType(seed.org.id, appId, {
			name: `protected-${randomUUID().slice(0, 8)}`,
			isProtected: false,
		});
		await MockFGAClient.writeTuples([
			{ user: `app:${appId}`, relation: "app", object: `env_type:${protectedType.id}` },
			{ user: `org:${seed.org.id}`, relation: "org", object: `env_type:${protectedType.id}` },
		]);
		const protectedKey = `TV_${randomUUID().slice(0, 8).toUpperCase()}`;
		await createEnvOn(protectedType.id, protectedKey, fixture);
		const db = await getDB();
		await db
			.updateTable("env_type")
			.set({ is_protected: true, updated_at: new Date() })
			.where("id", "=", protectedType.id)
			.where("org_id", "=", seed.org.id)
			.execute();
		const protectedRequest = await requestCollection(seed.masterUser.token, {
			name: protectedKey,
			session_id: sessionId,
			app_id: appId,
			env_type_id: protectedType.id,
		});
		expect(protectedRequest.item.status).toBe("pending_collection");
		expect(protectedRequest.item.stub).toBe(TOKEN_VAULT_STUB);
		expect(protectedRequest.item.value).toBeUndefined();
		const protectedRow = await referenceRow(String(protectedRequest.item.reference));
		expect(protectedRow.status).toBe("pending_collection");
		expect(protectedRow.app_id).toBe(appId);
		expect(protectedRow.env_type_id).toBe(protectedType.id);
		expect(protectedRow.env_key).toBeNull();
		const early = await toolCall(seed.masterUser.token, "token_vault_exec", {
			reference: protectedRequest.item.reference,
			command: [process.execPath, "-e", "process.exit(0)"],
			env_name: "TV_INJECT",
		});
		const earlyBody = await expectError(early, 422, "TOKEN_VAULT_NOT_READY");
		assertAbsent([protectedRequest.body, protectedRequest.item, earlyBody, logs], fixture);

		const locked = await putSettings(seed.masterUser.token, { protected_requires_approval: false });
		await expectError(locked, 422, "TOKEN_VAULT_PROTECTED_APPROVAL_LOCKED");
		const echoed = await putSettings(seed.masterUser.token, {
			auto_approve_non_protected: true,
			protected_requires_approval: true,
		});
		const echoedBody = await readBody(echoed);
		expect(echoed.status).toBe(200);
		expect(echoedBody.protected_requires_approval).toBe(true);
		expect(echoedBody.auto_approve_non_protected).toBe(true);
		const finalMeta = await orgMeta(seed.org.id);
		expect(finalMeta.protected_requires_approval).toBeUndefined();
		expect(finalMeta.token_vault_auto_approve_non_protected).toBe(true);
		expect(finalMeta.token_vault_enabled).toBe(true);

		const audits = await auditRows(seed.org.id, "token_vault_approval_policy_updated");
		expect(audits.some(row => row.details.auto_approve_non_protected === false)).toBe(true);
		expect(audits.some(row => row.details.auto_approve_non_protected === true)).toBe(true);
		assertAbsent([audits, logs], fixture);
	});

	test("a human authorizes a pending request without sending a value", async () => {
		const fixture = `fixture-${randomUUID()}`;
		const key = `TV_${randomUUID().slice(0, 8).toUpperCase()}`;
		const sessionId = randomUUID();
		await enableFor(seed.masterUser.token);
		await createEnv(key, fixture);

		const db = await getDB();
		const app = await db.selectFrom("app").select("name").where("id", "=", appId).executeTakeFirstOrThrow();
		const reference = randomUUID();
		const now = new Date();
		await db.insertInto("token_vault_reference").values({
			id: reference,
			org_id: seed.org.id,
			kind: "llm_request",
			name: key,
			app_id: appId,
			env_type_id: envTypeId,
			env_key: key,
			session_id: sessionId,
			status: "pending_collection",
			created_by: seed.masterUser.id,
			created_at: now,
			updated_at: now,
		}).execute();

		const rejected = await testRequest(`/api/token_vault/requests/${reference}/authorize`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { value: fixture },
		});
		const rejectedBody = await expectError(rejected, 422, "TOKEN_VAULT_VALUE_REJECTED");
		assertAbsent([rejectedBody, logs], fixture);

		const denied = await testRequest(`/api/token_vault/requests/${reference}/authorize`, {
			method: "POST",
			token: viewerToken,
			body: {},
		});
		const deniedBody = await expectError(denied, 403, "TOKEN_VAULT_FORBIDDEN");
		assertAbsent(deniedBody, fixture);

		const listed = await testRequest("/api/token_vault/requests", { token: seed.masterUser.token });
		const listedBody = await readBody(listed);
		if (listed.status !== 200) {
			throw new Error(`list requests failed status=${listed.status} code=${listedBody.code ?? ""}`);
		}
		const items = listedBody.items as Array<Record<string, unknown>>;
		const item = items.find(row => row.reference === reference);
		if (!item) throw new Error("pending request was not listed");
		expect(item.secret_name).toBe(key);
		expect(item.app_name).toBe(app.name);
		expect(item.environment_type).toBe("development");
		expect(item.protected).toBe(false);
		expect(item.session_id).toBe(sessionId);
		expect(item.status).toBe("pending_collection");
		expect(item.stub).toBe(TOKEN_VAULT_STUB);
		expect(item.value).toBeUndefined();
		assertAbsent([listedBody, logs], fixture);

		const authorized = await testRequest(`/api/token_vault/requests/${reference}/authorize`, {
			method: "POST",
			token: seed.masterUser.token,
			body: {},
		});
		const authorizedBody = await readBody(authorized);
		if (authorized.status !== 200) {
			throw new Error(`authorize failed status=${authorized.status} code=${authorizedBody.code ?? ""}`);
		}
		expect(authorizedBody.reference).toBe(reference);
		expect(authorizedBody.status).toBe("active");
		expect(authorizedBody.stub).toBe(TOKEN_VAULT_STUB);
		expect(authorizedBody.value).toBeUndefined();
		const audits = await auditRows(seed.org.id, "token_vault_request_authorized");
		expect(audits.some(row => row.details.reference_id === reference)).toBe(true);
		assertAbsent([authorizedBody, audits, logs], fixture);

		process.env.TOKEN_VAULT_PARENT_MARKER = "parent-only";
		try {
			const ran = await toolCall(seed.masterUser.token, "token_vault_exec", {
				reference,
				command: [process.execPath, "-e", HASH_SCRIPT, digest(fixture)],
				env_name: "TV_INJECT",
			});
			const ranBody = await readBody(ran);
			if (ran.status !== 200) {
				throw new Error(`exec after authorize failed status=${ran.status} code=${ranBody.code ?? ""}`);
			}
			const parsed = JSON.parse(ranBody.result.content[0].text);
			assertMarker(parsed.stdout, "CHILD_SAW_VALUE");
			expect(parsed.stub).toBe(TOKEN_VAULT_STUB);
			assertAbsent([ranBody, parsed, logs], fixture);
		} finally {
			delete process.env.TOKEN_VAULT_PARENT_MARKER;
		}

		const protectedEnv = await seedEnvType(seed.org.id, appId, {
			name: `production-${randomUUID().slice(0, 8)}`,
			isProtected: true,
			isDefault: false,
		});
		const protectedReference = randomUUID();
		const protectedName = `PROT_${randomUUID().slice(0, 8).toUpperCase()}`;
		await db.insertInto("token_vault_reference").values({
			id: protectedReference,
			org_id: seed.org.id,
			kind: "llm_request",
			name: protectedName,
			app_id: appId,
			env_type_id: protectedEnv.id,
			env_key: protectedName,
			session_id: randomUUID(),
			status: "pending_collection",
			created_by: seed.masterUser.id,
			created_at: new Date(),
			updated_at: new Date(),
		}).execute();

		const again = await testRequest("/api/token_vault/requests", { token: seed.masterUser.token });
		const againBody = await readBody(again);
		const protectedItem = (againBody.items as Array<Record<string, unknown>>).find(
			row => row.reference === protectedReference,
		);
		if (!protectedItem) throw new Error("protected request was not listed");
		expect(protectedItem.protected).toBe(true);
		expect(protectedItem.environment_type).toBe(protectedEnv.name);
		expect(protectedItem.app_name).toBe(app.name);
		expect(protectedItem.secret_name).toBe(protectedName);
		expect(protectedItem.value).toBeUndefined();

		const notReady = await testRequest(`/api/token_vault/requests/${protectedReference}/authorize`, {
			method: "POST",
			token: seed.masterUser.token,
			body: {},
		});
		const notReadyBody = await expectError(notReady, 422, "TOKEN_VAULT_NOT_READY");
		assertAbsent([againBody, notReadyBody, logs], fixture);
		const still = await db
			.selectFrom("token_vault_reference")
			.select("status")
			.where("id", "=", protectedReference)
			.executeTakeFirstOrThrow();
		expect(still.status).toBe("pending_collection");
	});

	test("token_vault scope gates tool list and call", async () => {
		await enableFor(seed.masterUser.token);
		const legacy = seed.masterUser.token;
		const explicit = vaultJwt({ scope: "openid profile email" });
		const consentedOff = vaultJwt({ scope: "openid", scope_consent: "selected" });
		const consentedOn = vaultJwt({ scope: "openid token_vault", scope_consent: "selected" });
		const names = ["token_vault_list", "token_vault_read", "token_vault_exec", "token_vault_request_secret"];

		expect(await toolNames(legacy)).toEqual(names);
		expect(await toolNames(explicit)).toEqual(names);
		expect(await toolNames(consentedOn)).toEqual(names);
		const allowedCall = await toolCall(consentedOn, "token_vault_list", {});
		if (allowedCall.status !== 200) {
			const body = await readBody(allowedCall);
			throw new Error(`checked call failed status=${allowedCall.status} code=${body.code ?? ""}`);
		}

		expect(await toolNames(consentedOff)).toEqual([]);
		const deniedList = await toolCall(consentedOff, "token_vault_list", {});
		const deniedBody = await expectError(deniedList, 403, "TOKEN_VAULT_SCOPE_REQUIRED");
		expect(deniedBody.error).toContain("Token Vault access");
		const deniedHeader = deniedList.headers.get("WWW-Authenticate") ?? "";
		expect(deniedHeader).toContain('error="insufficient_scope"');
		expect(deniedHeader).toContain('scope="token_vault"');
		expect(deniedHeader).toContain("resource_metadata=");
		await expectError(await toolCall(consentedOff, "token_vault_read", { reference: "missing" }), 403, "TOKEN_VAULT_SCOPE_REQUIRED");

		const started = await mcp(consentedOff, { jsonrpc: "2.0", id: "init", method: "initialize" });
		const startedBody = await readBody(started);
		expect(started.status).toBe(200);
		expect(startedBody.result.protocolVersion).toBe("2025-11-25");

		await withRequireScope("on", async () => {
			expect(await toolNames(legacy)).toEqual([]);
			expect(await toolNames(explicit)).toEqual([]);
			await expectError(await toolCall(legacy, "token_vault_exec", {}), 403, "TOKEN_VAULT_SCOPE_REQUIRED");
			await expectError(await toolCall(explicit, "token_vault_request_secret", {}), 403, "TOKEN_VAULT_SCOPE_REQUIRED");
			expect(await toolNames(consentedOn)).toEqual(names);
			const still = await mcp(legacy, { jsonrpc: "2.0", id: "init", method: "initialize" });
			expect(still.status).toBe(200);
		});

		expect(await toolNames(legacy)).toEqual(names);

		await withGate(undefined, async () => {
			await expectError(await toolCall(consentedOff, "token_vault_list", {}), 403, "TOKEN_VAULT_DISABLED");
		});
	});
});

function vaultJwt(claims: Record<string, unknown>) {
	const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
	const payload = Buffer.from(JSON.stringify({
		sub: seed.masterUser.authServiceId,
		iss: config.ATRIUM_ISSUER.replace(/\/$/, ""),
		aud: "test",
		...claims,
	})).toString("base64url");
	return `${header}.${payload}.sig`;
}

async function withRequireScope(value: string | undefined, run: () => Promise<void>) {
	const current = process.env.TOKEN_VAULT_REQUIRE_SCOPE;
	if (value === undefined) delete process.env.TOKEN_VAULT_REQUIRE_SCOPE;
	else process.env.TOKEN_VAULT_REQUIRE_SCOPE = value;
	try {
		await run();
	} finally {
		if (current === undefined) delete process.env.TOKEN_VAULT_REQUIRE_SCOPE;
		else process.env.TOKEN_VAULT_REQUIRE_SCOPE = current;
	}
}

async function toolNames(token: string) {
	const res = await mcp(token, { jsonrpc: "2.0", id: "scope", method: "tools/list" });
	const body = await readBody(res);
	if (res.status !== 200) {
		throw new Error(`tools/list failed status=${res.status} code=${body.code ?? ""}`);
	}
	const tools = body.result?.tools;
	if (!Array.isArray(tools)) throw new Error("tools list missing");
	return tools.map(tool => tool.name);
}

async function deviceKey() {
	const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
	const jwk = await exportJWK(publicKey);
	const jkt = await calculateJwkThumbprint(jwk, "sha256");
	return { privateKey, jwk, jkt };
}

async function dpopProof(input: {
	key: CryptoKey;
	jwk: JWK;
	method: string;
	url: string;
	accessToken: string;
}) {
	const digestBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input.accessToken));
	return new SignJWT({
		htm: input.method,
		htu: input.url,
		jti: crypto.randomUUID(),
		ath: Buffer.from(digestBytes).toString("base64url"),
	})
		.setProtectedHeader({ alg: "ES256", typ: "dpop+jwt", jwk: input.jwk as JWTHeaderParameters["jwk"] })
		.setIssuedAt()
		.sign(input.key);
}

async function cliSession(seeded: SeedOrgResult) {
	const device = await deviceKey();
	const token = await new SignJWT({
		client_id: config.ATRIUM_CLI_CLIENT_ID,
		cnf: { jkt: device.jkt },
	})
		.setProtectedHeader({ alg: "ES256" })
		.setIssuer(identity.getIdentityIssuer())
		.setSubject(seeded.masterUser.authServiceId)
		.setIssuedAt()
		.setExpirationTime("15m")
		.sign(device.privateKey);
	return { ...device, token };
}

async function cliRequest(
	session: Awaited<ReturnType<typeof cliSession>>,
	path: string,
	method: string,
	body?: Record<string, unknown>,
) {
	const url = `http://localhost${path}`;
	const proof = await dpopProof({
		key: session.privateKey,
		jwk: session.jwk,
		method,
		url,
		accessToken: session.token,
	});
	const res = await testRequest(path, {
		method,
		headers: {
			Authorization: `DPoP ${session.token}`,
			DPoP: proof,
		},
		body,
	});
	return { res };
}

async function registerCli(session: Awaited<ReturnType<typeof cliSession>>) {
	const call = await cliRequest(session, "/api/access/cli/session", "POST");
	const body = await readBody(call.res);
	return { status: call.res.status, body };
}

function cliTool(session: Awaited<ReturnType<typeof cliSession>>, name: string, args: Record<string, unknown>) {
	return cliRequest(session, "/api/token_vault/mcp", "POST", {
		jsonrpc: "2.0",
		id: "token-vault-cli",
		method: "tools/call",
		params: { name, arguments: args },
	});
}

async function deviceByThumbprint(jkt: string) {
	const db = await getDB();
	return db
		.selectFrom("session_devices")
		.select(["id", "approval_status"])
		.where("jkt", "=", jkt)
		.where("revoked_at", "is", null)
		.executeTakeFirst();
}

async function orgMetadata(orgId: string) {
	const org = await OrgService.getOrg(orgId);
	return { ...(org.metadata ?? {}) } as Record<string, unknown>;
}
