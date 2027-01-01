import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";

import { sessionClientRequiresDpop } from "@/helpers/dpop";
import { generateKeyPair, rsaLayerDecrypt } from "@/helpers/key-store";
import { AgentClientService } from "@/services/mcp/agent-client.service";
import { SecretStorePiTService } from "@/services/secret_store_pit.service";
import {
	AGENT_ACCESS_QUEUE_PATH,
	AGENT_CHECK_ACCESS_PENDING,
	clearMcpCallLogs,
	containsPipelineMetadata,
	publishMcpResult,
	readMcpCallLogs,
} from "@/services/mcp/redaction";
import {
	agentDcrRegistrationEnabled,
	cliDevicesRequireApproval,
	enforceBetaDevice,
	OrgService,
} from "@/services/org.service";
import { config } from "@/utils/env";

import { getDB, seedApp, seedEnvType, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { MockFGAClient, setupUserOrgTuples } from "../helpers/fga";
import { resetVaultStore } from "../helpers/kms";
import { testRequest } from "../helpers/request";

function registrarHeaders() {
	const token = Buffer.from(
		`${config.ATRIUM_AGENT_DCR_CLIENT_ID}:${config.ATRIUM_AGENT_DCR_CLIENT_SECRET}`,
	).toString("base64");
	return { Authorization: `Basic ${token}` };
}

function generatedValue() {
	return randomBytes(24).toString("base64url");
}

function digestOf(value: string) {
	return createHash("sha256").update(value).digest("hex");
}

async function clientCount(orgId: string) {
	const db = await getDB();
	const rows = await db.selectFrom("mcp_agent_client").select("id").where("org_id", "=", orgId).execute();
	return rows.length;
}

async function secretCount(orgId: string) {
	const db = await getDB();
	const rows = await db.selectFrom("mcp_secret").select("id").where("org_id", "=", orgId).execute();
	return rows.length;
}

async function atriumEvents(orgId: string) {
	const db = await getDB();
	return db
		.selectFrom("atrium_audit_event")
		.select(["actor_client_id", "action", "metadata"])
		.where("org_id", "=", orgId)
		.execute();
}

async function flagAudits(orgId: string) {
	const db = await getDB();
	const rows = await db
		.selectFrom("audit_log")
		.select(["action", "details"])
		.where("org_id", "=", orgId)
		.where("action", "=", "org_updated")
		.execute();
	return rows.filter(row => String(row.details ?? "").includes("agent_dcr_registration"));
}

async function insertProductSecret(
	orgId: string,
	appId: string,
	envTypeId: string,
	key: string,
	value: string,
	userId: string,
) {
	await SecretStorePiTService.createSecretStorePiT({
		org_id: orgId,
		app_id: appId,
		env_type_id: envTypeId,
		change_request_message: `MCP seed ${key}`,
		user_id: userId,
		envs: [{ key, value, operation: "CREATE" }],
	});
}

async function storedDigest(orgId: string, appId: string, envTypeId: string, key: string, privateKey?: string) {
	const rows = await SecretStorePiTService.getCurrentSecretState({
		org_id: orgId,
		app_id: appId,
		env_type_id: envTypeId,
	});
	const row = rows.find(item => item.key === key);
	if (!row) return "";
	return digestOf(privateKey ? rsaLayerDecrypt(row.value, privateKey) : row.value);
}

function register(orgId: string, clientName: string, extra?: { token?: string; apiKey?: string }) {
	return testRequest("/api/mcp/oauth/register", {
		method: "POST",
		headers: extra?.token || extra?.apiKey ? {} : registrarHeaders(),
		token: extra?.token,
		apiKey: extra?.apiKey,
		body: { client_name: clientName, org_id: orgId },
	});
}

function issue(clientId: string, clientSecret: string, extra?: { token?: string; apiKey?: string }) {
	return testRequest("/api/mcp/oauth/token", {
		method: "POST",
		token: extra?.token,
		apiKey: extra?.apiKey,
		body: { grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret },
	});
}

function rpc(token: string, method: string, params?: unknown, extra?: { apiKey?: string }) {
	return testRequest("/api/mcp", {
		method: "POST",
		token: token || undefined,
		apiKey: extra?.apiKey,
		body: { jsonrpc: "2.0", id: 1, method, params },
	});
}

function callTool(token: string, name: string, args: Record<string, unknown> = {}) {
	return rpc(token, "tools/call", { name, arguments: args });
}

function toolPayload(body: {
	result?: { content?: Array<{ type?: string; text?: string }>; structuredContent?: Record<string, unknown> };
}) {
	const text = body.result?.content?.[0]?.text ?? "";
	expect(body.result?.content?.[0]?.type).toBe("text");
	const parsed = JSON.parse(text) as Record<string, unknown>;
	expect(body.result?.structuredContent).toEqual(parsed);
	return parsed;
}

async function setFlag(token: string, enabled: boolean) {
	const res = await testRequest("/api/mcp/agent-dcr", {
		method: "PATCH",
		token,
		body: { enabled },
	});
	return res;
}

async function enable(seed: SeedOrgResult) {
	const res = await setFlag(seed.masterUser.token, true);
	expect(res.status).toBe(200);
}

async function provision(seed: SeedOrgResult, name: string) {
	await enable(seed);
	const registered = await register(seed.org.id, name);
	expect(registered.status).toBe(201);
	const created = (await registered.json()) as {
		id: string;
		client_id: string;
		client_secret: string;
		client_name: string;
	};
	const tok = await issue(created.client_id, created.client_secret);
	expect(tok.status).toBe(200);
	const tokenBody = (await tok.json()) as { access_token?: string; token_type?: string };
	expect(tokenBody.token_type).toBe("Bearer");
	expect(typeof tokenBody.access_token === "string" && tokenBody.access_token.length > 20).toBe(true);
	return { ...created, accessToken: tokenBody.access_token as string };
}

function toolText(body: { result?: { content?: Array<{ text?: string }> } }) {
	return body.result?.content?.[0]?.text ?? "";
}

describe("mcp exposure", () => {
	test("keeps session proof requirements on cli and web clients", () => {
		expect(sessionClientRequiresDpop(config.ATRIUM_AGENT_DCR_CLIENT_ID)).toBe(false);
		expect(sessionClientRequiresDpop(config.ATRIUM_CLI_CLIENT_ID)).toBe(true);
		expect(sessionClientRequiresDpop(config.ATRIUM_WEB_CLIENT_ID)).toBe(true);
	});

	test("AC-1 AC-6 registers a named client and rejects static credentials", async () => {
		const seed = await seedOrg();
		await enable(seed);
		const staticKey = randomBytes(12).toString("hex");
		const preShared = randomBytes(18).toString("base64url");

		const byKey = await register(seed.org.id, "Static key", { apiKey: staticKey });
		expect(byKey.status).toBe(401);
		expect((await byKey.json()).code).toBe("AGENT_DCR_AUTH_REJECTED");

		const byBearer = await register(seed.org.id, "Pre-shared", { token: preShared });
		expect(byBearer.status).toBe(401);
		expect(await clientCount(seed.org.id)).toBe(0);

		const userBearer = await register(seed.org.id, "User bearer", { token: seed.masterUser.token });
		expect(userBearer.status).toBe(401);
		expect(await clientCount(seed.org.id)).toBe(0);

		const denied = await testRequest("/api/mcp/oauth/execute", {
			method: "POST",
			headers: registrarHeaders(),
			body: { operation: "user.create" },
		});
		expect(denied.status).toBe(403);
		expect((await denied.json()).code).toBe("ATRIUM_GRANT_DENIED");
		expect(await atriumEvents(seed.org.id)).toHaveLength(0);
		expect(await clientCount(seed.org.id)).toBe(0);

		const allowed = await testRequest("/api/mcp/oauth/execute", {
			method: "POST",
			headers: registrarHeaders(),
			body: { operation: "dcr:client.create" },
		});
		expect(allowed.status).toBe(200);
		const allowedBody = await allowed.json();
		expect(allowedBody.allowed).toBe(true);
		expect(allowedBody.grants).toEqual(["dcr:client.create"]);
		expect(await clientCount(seed.org.id)).toBe(0);
		expect(await atriumEvents(seed.org.id)).toHaveLength(0);

		const view = await testRequest("/api/mcp/oauth/client", { headers: registrarHeaders() });
		expect(view.status).toBe(200);
		const clientView = await view.json();
		expect(clientView.client_id).toBe(config.ATRIUM_AGENT_DCR_CLIENT_ID);
		expect(clientView.grants).toEqual(["dcr:client.create"]);
		expect(Object.prototype.hasOwnProperty.call(clientView, "secret")).toBe(false);
		expect(Object.prototype.hasOwnProperty.call(clientView, "client_secret")).toBe(false);
		expect(JSON.stringify(clientView).includes(config.ATRIUM_AGENT_DCR_CLIENT_SECRET)).toBe(false);

		const registered = await register(seed.org.id, "Build agent");
		expect(registered.status).toBe(201);
		const created = (await registered.json()) as {
			client_id: string;
			client_secret: string;
			client_name: string;
			approval_status: string;
		};
		expect(created.client_name).toBe("Build agent");
		expect(created.approval_status).toBe("pending");
		expect(created.client_id.startsWith("agent_")).toBe(true);
		expect(await clientCount(seed.org.id)).toBe(1);

		const events = await atriumEvents(seed.org.id);
		expect(events).toHaveLength(1);
		expect(events[0]?.actor_client_id).toBe(config.ATRIUM_AGENT_DCR_CLIENT_ID);
		expect(events[0]?.action).toBe("client.register");
		const proof = JSON.stringify(events[0]?.metadata ?? {});
		expect(proof.includes("client_secret")).toBe(false);
		expect(proof.includes(created.client_secret)).toBe(false);
		expect(proof.includes("secret_hash")).toBe(false);

		const wrong = await issue(created.client_id, generatedValue());
		expect(wrong.status).toBe(401);
		const withKey = await issue(created.client_id, created.client_secret, { apiKey: staticKey });
		expect(withKey.status).toBe(401);
		const withBearer = await issue(created.client_id, created.client_secret, { token: preShared });
		expect(withBearer.status).toBe(401);

		const issued = await issue(created.client_id, created.client_secret);
		expect(issued.status).toBe(200);
		const tokenBody = (await issued.json()) as { access_token?: string };
		expect(typeof tokenBody.access_token === "string" && tokenBody.access_token.length > 20).toBe(true);

		const randomBearer = await rpc(preShared, "tools/list");
		expect(randomBearer.status).toBe(401);
		expect((await randomBearer.json()).code).toBe("AGENT_AUTH_REJECTED");
		const keyed = await rpc("", "tools/list", undefined, { apiKey: staticKey });
		expect(keyed.status).toBe(401);
	});

	test("AC-7 keeps agent registration off until an admin or manager enables it", async () => {
		const seed = await seedOrg();
		const manager = await seedUser(seed.org.id, seed.roles.manager.id);
		const developer = await seedUser(seed.org.id, seed.roles.developer.id);
		const billingAdmin = await seedUser(seed.org.id, seed.roles.admin.id);

		const initial = await testRequest("/api/mcp/agent-dcr", { token: developer.token });
		expect(initial.status).toBe(200);
		expect((await initial.json()).agent_dcr_registration).toBe(false);

		const blocked = await register(seed.org.id, "Closed");
		expect(blocked.status).toBe(403);
		expect((await blocked.json()).code).toBe("AGENT_DCR_DISABLED");
		expect(await clientCount(seed.org.id)).toBe(0);
		expect(await atriumEvents(seed.org.id)).toHaveLength(0);

		const developerFlip = await setFlag(developer.token, true);
		expect(developerFlip.status).toBe(403);
		expect((await developerFlip.json()).code).toBe("AGENT_DCR_FORBIDDEN");
		const billingFlip = await setFlag(billingAdmin.token, true);
		expect(billingFlip.status).toBe(403);
		expect(await flagAudits(seed.org.id)).toHaveLength(0);
		expect((await testRequest("/api/mcp/agent-dcr", { token: seed.masterUser.token }).then(r => r.json())).agent_dcr_registration).toBe(false);

		const managerFlip = await setFlag(manager.token, true);
		expect(managerFlip.status).toBe(200);
		expect((await managerFlip.json()).agent_dcr_registration).toBe(true);
		const audits = await flagAudits(seed.org.id);
		expect(audits).toHaveLength(1);
		expect(audits[0]?.action).toBe("org_updated");
		expect(String(audits[0]?.details ?? "").includes("agent_dcr_registration")).toBe(true);

		const org = await OrgService.getOrg(seed.org.id);
		expect(agentDcrRegistrationEnabled(org.metadata)).toBe(true);
		expect(enforceBetaDevice(org.metadata)).toBe(false);
		expect(cliDevicesRequireApproval(org.metadata)).toBe(false);

		const opened = await register(seed.org.id, "Opened");
		expect(opened.status).toBe(201);
		const created = (await opened.json()) as { client_id: string; client_secret: string };
		const tok = await issue(created.client_id, created.client_secret);
		expect(tok.status).toBe(200);
		const accessToken = ((await tok.json()) as { access_token: string }).access_token;
		const checked = await callTool(accessToken, "check_access");
		expect(checked.status).toBe(200);
		const checkedBody = await checked.json();
		expect(toolText(checkedBody)).toBe(
			`${AGENT_CHECK_ACCESS_PENDING}\nAgent access approval queue: ${AGENT_ACCESS_QUEUE_PATH}`,
		);
		expect(containsPipelineMetadata(checkedBody)).toBe(false);

		const masterOff = await setFlag(seed.masterUser.token, false);
		expect(masterOff.status).toBe(200);
		const closedAgain = await register(seed.org.id, "Closed again");
		expect(closedAgain.status).toBe(403);
		expect((await closedAgain.json()).code).toBe("AGENT_DCR_DISABLED");
		expect(await flagAudits(seed.org.id)).toHaveLength(2);
	});

	test("AC-2 AC-3 leaves an unapproved agent able to check access only", async () => {
		const seed = await seedOrg();
		const agent = await provision(seed, "Pending agent");
		const checked = await callTool(agent.accessToken, "check_access");
		expect(checked.status).toBe(200);
		const checkedBody = await checked.json();
		expect(toolText(checkedBody)).toBe(
			`${AGENT_CHECK_ACCESS_PENDING}\nAgent access approval queue: ${AGENT_ACCESS_QUEUE_PATH}`,
		);
		expect(containsPipelineMetadata(checkedBody)).toBe(false);
		expect(JSON.stringify(checkedBody).includes(agent.client_secret)).toBe(false);

		for (const name of [
			"list_projects",
			"list_environments",
			"list_change_requests",
			"list_agent_changes",
			"list_members",
			"list_audit",
			"get_secret",
			"create_secret",
			"list_agent_access",
		]) {
			const denied = await callTool(agent.accessToken, name, {
				app_id: "missing",
				env_type_id: "missing",
				key: "TOKEN",
				value: generatedValue(),
			});
			expect(denied.status).toBe(403);
			const body = await denied.json();
			expect(body.code).toBe("AGENT_NOT_APPROVED");
			expect(containsPipelineMetadata(body)).toBe(false);
			expect(JSON.stringify(body).includes(agent.client_secret)).toBe(false);
		}

		for (const method of ["tools/list", "initialize", "ping"]) {
			const denied = await rpc(agent.accessToken, method);
			expect(denied.status).toBe(403);
			expect((await denied.json()).code).toBe("AGENT_NOT_APPROVED");
		}

		const still = await callTool(agent.accessToken, "check_access");
		expect(still.status).toBe(200);
		expect(toolText(await still.json()).includes(AGENT_CHECK_ACCESS_PENDING)).toBe(true);
	});

	test("AC-4 AC-5 approves one client and keeps the agent queue separate", async () => {
		const seed = await seedOrg();
		const app = await seedApp(seed.org.id, { name: "Queue project" });
		const first = await provision(seed, "Agent A");
		const secondRegistered = await register(seed.org.id, "Agent B");
		expect(secondRegistered.status).toBe(201);
		const secondCreated = (await secondRegistered.json()) as {
			id: string;
			client_id: string;
			client_secret: string;
		};
		const secondTok = await issue(secondCreated.client_id, secondCreated.client_secret);
		expect(secondTok.status).toBe(200);
		const secondToken = ((await secondTok.json()) as { access_token: string }).access_token;

		const queue = await testRequest("/api/mcp/agent-access", { token: seed.masterUser.token });
		expect(queue.status).toBe(200);
		const queueBody = await queue.json();
		expect(queueBody.queue).toBe("agent_access");
		expect(queueBody.items).toHaveLength(2);
		expect(queueBody.items.every((item: { kind?: string }) => item.kind === "agent_access")).toBe(true);
		expect(
			queueBody.items.every(
				(item: { source?: string; approval_status?: string; status?: string; client_id?: string; client_name?: string }) =>
					item.source === "dcr" &&
					item.approval_status === "pending" &&
					item.status === "pending" &&
					Boolean(item.client_id) &&
					Boolean(item.client_name),
			),
		).toBe(true);
		expect(containsPipelineMetadata(queueBody)).toBe(false);
		expect(JSON.stringify(queueBody).includes("submitter")).toBe(false);

		const sessionsBefore = await testRequest("/api/auth/sessions", { token: seed.masterUser.token });
		expect(sessionsBefore.status).toBe(200);
		const sessionsText = await sessionsBefore.text();
		expect(sessionsText.includes(first.client_id)).toBe(false);
		expect(sessionsText.includes("agent_access")).toBe(false);

		const approved = await testRequest(`/api/mcp/agent-access/${first.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(approved.status).toBe(200);
		expect((await approved.json()).kind).toBe("agent_access");

		const approvedCheck = await callTool(first.accessToken, "check_access");
		expect(toolText(await approvedCheck.json())).toBe("authentication successful");

		const later = await issue(first.client_id, first.client_secret);
		expect(later.status).toBe(200);
		const laterToken = ((await later.json()) as { access_token: string }).access_token;
		const firstRead = await callTool(first.accessToken, "list_projects");
		const laterRead = await callTool(laterToken, "list_projects");
		expect(firstRead.status).toBe(200);
		expect(laterRead.status).toBe(200);
		expect(JSON.stringify(await laterRead.json()).includes(app.name)).toBe(true);

		const secondRead = await callTool(secondToken, "list_projects");
		expect(secondRead.status).toBe(403);
		expect((await secondRead.json()).code).toBe("AGENT_NOT_APPROVED");
		const secondCheck = await callTool(secondToken, "check_access");
		expect(toolText(await secondCheck.json()).includes(AGENT_CHECK_ACCESS_PENDING)).toBe(true);

		const revoked = await testRequest(`/api/mcp/agent-access/${first.id}/revoke`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(revoked.status).toBe(200);
		for (const token of [first.accessToken, laterToken]) {
			const denied = await callTool(token, "list_projects");
			expect(denied.status).toBe(403);
			expect((await denied.json()).code).toBe("AGENT_REVOKED");
			const check = await callTool(token, "check_access");
			expect(check.status).toBe(403);
			expect((await check.json()).code).toBe("AGENT_REVOKED");
			const noted = await rpc(token, "notifications/initialized");
			expect(noted.status).toBe(403);
			expect((await noted.json()).code).toBe("AGENT_REVOKED");
		}
		const reissued = await issue(first.client_id, first.client_secret);
		expect(reissued.status).toBe(403);
		expect((await reissued.json()).code).toBe("AGENT_REVOKED");

		const other = await testRequest("/api/auth/me", { token: seed.masterUser.token });
		expect(other.status).toBe(200);
		const secondStill = await callTool(secondToken, "check_access");
		expect(secondStill.status).toBe(200);
	});

	test("AC-8 reads a redacted secret only after approval and only inside the org", async () => {
		const seed = await seedOrg();
		const other = await seedOrg();
		const app = await seedApp(seed.org.id, { name: `Visible ${seed.org.id.slice(0, 8)}` });
		const hidden = await seedApp(other.org.id, { name: `Hidden ${other.org.id.slice(0, 8)}` });
		const envType = await seedEnvType(seed.org.id, app.id);
		const raw = generatedValue();
		const agent = await provision(seed, "Reader");
		const pending = await register(seed.org.id, "Reader pending");
		const pendingCreated = (await pending.json()) as { client_id: string; client_secret: string };
		const pendingTok = await issue(pendingCreated.client_id, pendingCreated.client_secret);
		const pendingToken = ((await pendingTok.json()) as { access_token: string }).access_token;
		await enable(other);
		const outsider = await provision(other, "Outsider");

		const unapproved = await callTool(pendingToken, "get_secret", {
			app_id: app.id,
			env_type_id: envType.id,
			key: "DB_PASSWORD",
		});
		expect(unapproved.status).toBe(403);

		await testRequest(`/api/mcp/agent-access/${agent.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		const forbidden = await callTool(agent.accessToken, "create_secret", {
			app_id: app.id,
			env_type_id: envType.id,
			key: "DB_PASSWORD",
			value: raw,
		});
		expect(forbidden.status).toBe(422);
		expect((await forbidden.json()).code).toBe("MCP_SECRET_VALUE_FORBIDDEN");
		await insertProductSecret(seed.org.id, app.id, envType.id, "DB_PASSWORD", raw, seed.masterUser.id);

		const read = await callTool(agent.accessToken, "get_secret", {
			app_id: app.id,
			env_type_id: envType.id,
			key: "DB_PASSWORD",
		});
		expect(read.status).toBe(200);
		const readBody = await read.json();
		const readPayload = toolPayload(readBody);
		expect(readPayload.stub).toBe("********");
		expect(String(readPayload.reference).startsWith("secret://")).toBe(true);
		expect(JSON.stringify(readBody).includes(raw)).toBe(false);
		expect((await storedDigest(seed.org.id, app.id, envType.id, "DB_PASSWORD")) === digestOf(raw)).toBe(true);

		const projects = await callTool(agent.accessToken, "list_projects");
		const projectText = JSON.stringify(await projects.json());
		expect(projectText.includes(app.name)).toBe(true);
		expect(projectText.includes(hidden.name)).toBe(false);
		const outside = await callTool(outsider.accessToken, "list_projects");
		expect(JSON.stringify(await outside.json()).includes(app.name)).toBe(false);
	});

	test("AC-9 stages a change request and applies it once off the tool path", async () => {
		const toolSource = readFileSync(new URL("../../src/services/mcp/mcp-tool.service.ts", import.meta.url), "utf8");
		const stageSource = readFileSync(new URL("../../src/services/mcp/mcp-stage.service.ts", import.meta.url), "utf8");
		expect(toolSource.includes('insertInto("mcp_secret")')).toBe(false);
		expect(toolSource.includes("vaultWrite")).toBe(false);
		expect(toolSource.includes("secret_store")).toBe(false);
		expect(toolSource.includes("mcp-apply.service")).toBe(false);
		expect(toolSource.includes("vault_entry")).toBe(false);
		expect(stageSource.includes('insertInto("mcp_secret")')).toBe(false);
		expect(stageSource.includes("vaultWrite")).toBe(false);
		expect(stageSource.includes("secret_store")).toBe(false);
		expect(stageSource.includes("vault_entry")).toBe(false);

		const seed = await seedOrg();
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const developer = await seedUser(seed.org.id, seed.roles.developer.id);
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
		const raw = generatedValue();
		const agent = await provision(seed, "Writer");
		await testRequest(`/api/mcp/agent-access/${agent.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});

		expect(await secretCount(seed.org.id)).toBe(0);
		const forbidden = await callTool(agent.accessToken, "create_secret", {
			app_id: app.id,
			env_type_id: envType.id,
			key: "API_TOKEN",
			value: raw,
		});
		expect(forbidden.status).toBe(422);
		const forbiddenBody = await forbidden.json();
		expect(forbiddenBody.code).toBe("MCP_SECRET_VALUE_FORBIDDEN");
		expect(forbiddenBody.error).toBe("Values cannot be sent through MCP. Add secrets on the project's Secrets page in the dashboard. For variables, run: envsync push");
		expect(JSON.stringify(forbiddenBody).includes(raw)).toBe(false);

		const staged = await callTool(agent.accessToken, "create_secret", {
			app_id: app.id,
			env_type_id: envType.id,
			key: "API_TOKEN",
		});
		expect(staged.status).toBe(200);
		const stagedBody = await staged.json();
		const stagedPayload = toolPayload(stagedBody);
		expect(stagedPayload.status).toBe("pending");
		expect(stagedPayload.needs_cli_push).toBe(true);
		expect(JSON.stringify(stagedBody).includes(raw)).toBe(false);
		expect(await secretCount(seed.org.id)).toBe(0);

		const changeId = stagedPayload.change_request_id as string;
		const db = await getDB();
		const pending = await db
			.selectFrom("mcp_change_request")
			.select(["status", "operation", "agent_client_id", "proposed_value"])
			.where("id", "=", changeId)
			.executeTakeFirst();
		expect(pending?.status).toBe("pending");
		expect(pending?.operation).toBe("CREATE");
		expect(pending?.agent_client_id).toBe(agent.id);
		expect(pending?.proposed_value).toBe("");
		const author = await db
			.selectFrom("mcp_agent_client")
			.select(["atrium_client_id", "approval_status"])
			.where("id", "=", agent.id)
			.executeTakeFirst();
		expect(author?.atrium_client_id).toBeNull();
		expect(author?.approval_status).toBe("approved");

		const developerApply = await testRequest(`/api/mcp/change-requests/${changeId}/approve`, {
			method: "POST",
			token: developer.token,
		});
		expect(developerApply.status).toBe(403);
		expect(await secretCount(seed.org.id)).toBe(0);

		const emptyApply = await testRequest(`/api/mcp/change-requests/${changeId}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(emptyApply.status).toBe(422);
		expect((await emptyApply.json()).code).toBe("MCP_SECRET_VALUE_REQUIRED");

		const applied = await testRequest(`/api/mcp/change-requests/${changeId}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { value: raw },
		});
		expect(applied.status).toBe(200);
		const appliedBody = await applied.json();
		expect(appliedBody.status).toBe("approved");
		expect(Object.prototype.hasOwnProperty.call(appliedBody, "proposed_value")).toBe(false);
		expect(JSON.stringify(appliedBody).includes(raw)).toBe(false);
		expect(await secretCount(seed.org.id)).toBe(0);
		expect(await storedDigest(seed.org.id, app.id, envType.id, "API_TOKEN", keys.privateKey)).toBe(digestOf(raw));

		const listed = await callTool(agent.accessToken, "list_secrets", {
			app_id: app.id,
			env_type_id: envType.id,
		});
		expect(listed.status).toBe(200);
		const listedBody = JSON.stringify(await listed.json());
		expect(listedBody.includes(raw)).toBe(false);
		expect(listedBody.includes("API_TOKEN")).toBe(true);

		const again = await testRequest(`/api/mcp/change-requests/${changeId}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
			body: { value: raw },
		});
		expect(again.status).toBe(200);
		expect(await secretCount(seed.org.id)).toBe(0);
		resetVaultStore();
	});

	test("AC-10 returns a stub and keeps the raw value out of the result and logs", async () => {
		const raw = generatedValue();
		clearMcpCallLogs();
		const published = publishMcpResult({ reference: "secret://example", stub: "********", note: raw }, [raw]);
		expect(published.content[0]?.type).toBe("text");
		expect(JSON.parse(published.content[0]?.text ?? "{}")).toEqual(published.structuredContent);
		expect(published.structuredContent?.note).toBe("********");
		expect(JSON.stringify(published).includes(raw)).toBe(false);
		expect(readMcpCallLogs().some(line => line.includes(raw))).toBe(false);
		expect(JSON.stringify(published).includes("********")).toBe(true);

		const seed = await seedOrg();
		const app = await seedApp(seed.org.id);
		const envType = await seedEnvType(seed.org.id, app.id);
		const agent = await provision(seed, "Redacted");
		await testRequest(`/api/mcp/agent-access/${agent.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		await insertProductSecret(seed.org.id, app.id, envType.id, "CACHE_SECRET", raw, seed.masterUser.id);

		clearMcpCallLogs();
		const read = await callTool(agent.accessToken, "get_secret", {
			app_id: app.id,
			env_type_id: envType.id,
			key: "CACHE_SECRET",
		});
		expect(read.status).toBe(200);
		const body = await read.json();
		expect(JSON.stringify(body).includes(raw)).toBe(false);
		expect(toolPayload(body).stub).toBe("********");
		expect(readMcpCallLogs().some(line => line.includes(raw))).toBe(false);
		expect((await storedDigest(seed.org.id, app.id, envType.id, "CACHE_SECRET")) === digestOf(raw)).toBe(true);
		expect(await AgentClientService.registrationFlag(seed.org.id)).toBe(true);
	});

	test("read tools return content blocks and omit secret values", async () => {
		const seed = await seedOrg();
		const member = await seedUser(seed.org.id, seed.roles.developer.id, { fullName: "Ada Member" });
		const app = await seedApp(seed.org.id, { name: "Read catalog" });
		const envType = await seedEnvType(seed.org.id, app.id, { name: "staging" });
		const raw = generatedValue();
		const agent = await provision(seed, "Reader");
		await testRequest(`/api/mcp/agent-access/${agent.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});

		const db = await getDB();
		const now = new Date();
		const changeId = randomUUID();
		await db
			.insertInto("change_request")
			.values({
				id: changeId,
				org_id: seed.org.id,
				app_id: app.id,
				request_kind: "direct",
				target_env_type_id: envType.id,
				status: "pending",
				title: "Promote staging",
				message: raw,
				requested_by_user_id: member.id,
				created_at: now,
				updated_at: now,
			})
			.execute();
		await db
			.insertInto("audit_log")
			.values({
				id: randomUUID(),
				org_id: seed.org.id,
				user_id: member.id,
				action: "secret_read",
				details: JSON.stringify({ value: raw }),
				message: raw,
				previous_hash: null,
				entry_hash: null,
				created_at: now,
				updated_at: now,
			})
			.execute();

		const environments = toolPayload(await (await callTool(agent.accessToken, "list_environments", { app_id: app.id })).json());
		expect(environments.environments).toEqual([
			expect.objectContaining({ id: envType.id, name: "staging", app_id: app.id }),
		]);
		const missing = await callTool(agent.accessToken, "list_environments", { app_id: randomUUID() });
		expect(missing.status).toBe(404);
		expect((await missing.json()).code).toBe("MCP_PROJECT_NOT_FOUND");

		const changes = toolPayload(await (await callTool(agent.accessToken, "list_change_requests")).json());
		expect(changes.change_requests).toEqual([
			expect.objectContaining({ id: changeId, title: "Promote staging", status: "pending" }),
		]);
		expect(JSON.stringify(changes).includes(raw)).toBe(false);

		const members = toolPayload(await (await callTool(agent.accessToken, "list_members")).json()) as {
			members: Array<{ id: string; full_name: string | null }>;
		};
		expect(members.members.some(item => item.id === member.id && item.full_name === "Ada Member")).toBe(true);

		const events = toolPayload(await (await callTool(agent.accessToken, "list_audit")).json()) as {
			events: Array<{ action: string; user_id: string }>;
		};
		expect(events.events.some(item => item.action === "secret_read" && item.user_id === member.id)).toBe(true);
		expect(JSON.stringify(events).includes(raw)).toBe(false);
		expect(JSON.stringify(events).includes("details")).toBe(false);

		const staged = await callTool(agent.accessToken, "create_secret", {
			app_id: app.id,
			env_type_id: envType.id,
			key: "READ_CATALOG",
		});
		expect(staged.status).toBe(200);
		const agentChanges = toolPayload(await (await callTool(agent.accessToken, "list_agent_changes")).json()) as {
			agent_changes: Array<Record<string, unknown>>;
		};
		expect(agentChanges.agent_changes).toEqual([
			expect.objectContaining({ key: "READ_CATALOG", operation: "CREATE", status: "pending" }),
		]);
		expect(JSON.stringify(agentChanges).includes(raw)).toBe(false);
		expect(JSON.stringify(agentChanges).includes("proposed_value")).toBe(false);
	});
});
