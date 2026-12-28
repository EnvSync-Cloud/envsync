import { randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { sql } from "kysely";

import { invalidateCache } from "@/helpers/cache";
import { CacheKeys } from "@/helpers/cache-keys";
import { resetAtriumManagementTokenForTests } from "@/helpers/atrium-management";
import { AgentClientService } from "@/services/mcp/agent-client.service";
import {
	lookupAtriumRegisteredClientName,
	resetAtriumRegisteredNameForTests,
	setAtriumRegisteredNameForTests,
} from "@/services/mcp/atrium-registered-client";
import { agentDcrRegistrationEnabled, OrgService } from "@/services/org.service";
import { config } from "@/utils/env";

import { getDB, seedOrg, seedUser } from "../helpers/db";
import { testRequest } from "../helpers/request";

const NAME_WRITE_TRIGGER = "mcp_agent_name_write_fail_dev188";

function registrarHeaders() {
	const token = Buffer.from(
		`${config.ATRIUM_AGENT_DCR_CLIENT_ID}:${config.ATRIUM_AGENT_DCR_CLIENT_SECRET}`,
	).toString("base64");
	return { Authorization: `Basic ${token}` };
}

function occurrences(text: string, secret: string) {
	if (!secret) return 0;
	let count = 0;
	let from = 0;
	while (from < text.length) {
		const found = text.indexOf(secret, from);
		if (found < 0) break;
		count += 1;
		from = found + secret.length;
	}
	return count;
}

function requestUrl(input: RequestInfo | URL) {
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.href;
	return input.url;
}

async function clientCount(orgId: string) {
	const db = await getDB();
	const rows = await db.selectFrom("mcp_agent_client").select("id").where("org_id", "=", orgId).execute();
	return rows.length;
}

async function agentRow(id: string) {
	const db = await getDB();
	return db
		.selectFrom("mcp_agent_client")
		.select(["id", "client_name", "synced_client_name", "approval_status"])
		.where("id", "=", id)
		.executeTakeFirst();
}

async function enableRegistration(token: string) {
	const res = await testRequest("/api/mcp/agent-dcr", {
		method: "PATCH",
		token,
		body: { enabled: true },
	});
	expect(res.status).toBe(200);
}

async function insertLinked(orgId: string, atriumClientId: string, clientName: string, synced: string | null) {
	const db = await getDB();
	const id = randomUUID();
	const now = new Date();
	await db
		.insertInto("mcp_agent_client")
		.values({
			id,
			org_id: orgId,
			client_id: `agent_${id.replaceAll("-", "")}`,
			client_name: clientName,
			synced_client_name: synced,
			secret_hash: randomUUID(),
			approval_status: "pending",
			approved_at: null,
			revoked_at: null,
			created_at: now,
			updated_at: now,
			atrium_client_id: atriumClientId,
		})
		.execute();
	return id;
}

type LookupHandler = { status: number; body?: unknown };

async function withClientLookup(handlers: Record<string, LookupHandler>, run: () => Promise<void>) {
	const original = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = requestUrl(input);
		if (url.includes("/oauth/token")) {
			return Response.json({ access_token: "lookup-token", expires_in: 3600 });
		}
		const marker = "/api/clients/";
		const index = url.indexOf(marker);
		if (index >= 0) {
			const id = decodeURIComponent(url.slice(index + marker.length).split(/[?#]/, 1)[0] ?? "");
			const handler = handlers[id];
			if (!handler || handler.status === 404) return new Response(null, { status: 404 });
			return Response.json(handler.body ?? {});
		}
		return original(input, init);
	}) as typeof fetch;
	resetAtriumManagementTokenForTests();
	try {
		await run();
	} finally {
		globalThis.fetch = original;
		resetAtriumManagementTokenForTests();
	}
}

async function withNameWriteFailure(ids: readonly string[], run: () => Promise<void>) {
	for (const id of ids) {
		if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("refusing a non-uuid agent id");
	}
	const db = await getDB();
	const list = ids.map(id => `'${id}'`).join(", ");
	await sql.raw(`DROP TRIGGER IF EXISTS ${NAME_WRITE_TRIGGER} ON mcp_agent_client`).execute(db);
	await sql.raw(`
		CREATE OR REPLACE FUNCTION ${NAME_WRITE_TRIGGER}()
		RETURNS trigger
		LANGUAGE plpgsql
		AS $fn$
		BEGIN
			IF OLD.id IN (${list}) THEN
				RAISE EXCEPTION 'name write failed';
			END IF;
			RETURN NEW;
		END;
		$fn$
	`).execute(db);
	await sql.raw(`
		CREATE TRIGGER ${NAME_WRITE_TRIGGER}
		BEFORE UPDATE ON mcp_agent_client
		FOR EACH ROW
		EXECUTE FUNCTION ${NAME_WRITE_TRIGGER}()
	`).execute(db);
	try {
		await run();
	} finally {
		await sql.raw(`DROP TRIGGER IF EXISTS ${NAME_WRITE_TRIGGER} ON mcp_agent_client`).execute(db);
		await sql.raw(`DROP FUNCTION IF EXISTS ${NAME_WRITE_TRIGGER}()`).execute(db);
	}
}

describe("agent DCR register and token", () => {
	test("register rejects a missing registrar, name, or org", async () => {
		const seed = await seedOrg();
		const unknownOrgId = randomUUID();
		expect(await clientCount(seed.org.id)).toBe(0);

		const missingRegistrar = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			body: { client_name: "No registrar", org_id: seed.org.id },
		});
		expect(missingRegistrar.status).toBe(401);
		expect(await clientCount(seed.org.id)).toBe(0);

		const wrongRegistrar = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: { Authorization: `Basic ${Buffer.from("other-client:other-secret").toString("base64")}` },
			body: { client_name: "Wrong registrar", org_id: seed.org.id },
		});
		expect(wrongRegistrar.status).toBe(401);
		expect(await clientCount(seed.org.id)).toBe(0);

		const missingName = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: registrarHeaders(),
			body: { org_id: seed.org.id },
		});
		expect(missingName.status).toBe(400);
		expect((await missingName.json()).code).toBe("AGENT_DCR_INVALID");
		expect(await clientCount(seed.org.id)).toBe(0);

		const blankName = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: registrarHeaders(),
			body: { client_name: "   ", org_id: seed.org.id },
		});
		expect(blankName.status).toBe(400);
		expect((await blankName.json()).code).toBe("AGENT_DCR_INVALID");

		const longName = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: registrarHeaders(),
			body: { client_name: "n".repeat(81), org_id: seed.org.id },
		});
		expect(longName.status).toBe(400);
		expect((await longName.json()).code).toBe("AGENT_DCR_INVALID");
		expect(await clientCount(seed.org.id)).toBe(0);

		const unknownOrg = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: registrarHeaders(),
			body: { client_name: "Missing org", org_id: unknownOrgId },
		});
		expect(unknownOrg.status).toBe(404);
		const unknownBody = await unknownOrg.json();
		expect(unknownBody).toHaveProperty("code");
		expect(unknownBody.code).toBe("AGENT_DCR_ORG_NOT_FOUND");
		expect(await clientCount(seed.org.id)).toBe(0);
		expect(await clientCount(unknownOrgId)).toBe(0);
	});

	test("register reviews RFC 7591 fields and still accepts a simple registrar body", async () => {
		const seed = await seedOrg();
		await enableRegistration(seed.masterUser.token);

		const simple = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: registrarHeaders(),
			body: { client_name: "Simple registrar", org_id: seed.org.id },
		});
		expect(simple.status).toBe(201);
		expect((await simple.json()).consent_required).toBe(true);

		const skipped = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: registrarHeaders(),
			body: { client_name: "Skip consent", org_id: seed.org.id, skip_consent: true },
		});
		expect(skipped.status).toBe(400);
		expect((await skipped.json()).code).toBe("invalid_client_metadata");

		const badRedirect = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: registrarHeaders(),
			body: {
				client_name: "Bad redirect",
				org_id: seed.org.id,
				redirect_uris: ["https://evil.example/cb"],
				code_challenge_method: "S256",
				token_endpoint_auth_method: "none",
			},
		});
		expect(badRedirect.status).toBe(400);
		expect((await badRedirect.json()).code).toBe("invalid_redirect_uri");

		const okRfc = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: registrarHeaders(),
			body: {
				client_name: "Rfc client",
				org_id: seed.org.id,
				redirect_uris: ["http://127.0.0.1:8787/cb"],
				code_challenge_method: "S256",
				token_endpoint_auth_method: "none",
			},
		});
		expect(okRfc.status).toBe(201);
		expect((await okRfc.json()).consent_required).toBe(true);
		expect(await clientCount(seed.org.id)).toBe(2);
	});

	test("register then token returns the secret only once", async () => {
		const seed = await seedOrg();
		await enableRegistration(seed.masterUser.token);

		const registered = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: registrarHeaders(),
			body: { client_name: "Once", org_id: seed.org.id },
		});
		expect(registered.status).toBe(201);
		const created = (await registered.json()) as Record<string, unknown>;
		expect(typeof created.client_secret).toBe("string");
		if (typeof created.client_secret !== "string") return;
		const secret = created.client_secret;
		expect(secret.length).toBeGreaterThan(20);
		expect(occurrences(JSON.stringify(created), secret)).toBe(1);
		expect(typeof created.client_id).toBe("string");
		expect(created.approval_status).toBe("pending");
		expect(created.consent_required).toBe(true);
		if (typeof created.client_id !== "string") return;
		const clientId = created.client_id;

		const listed = await testRequest("/api/mcp/agent-access", { token: seed.masterUser.token });
		expect(listed.status).toBe(200);
		const listedBody = await listed.json();
		const registrar = await testRequest("/api/mcp/oauth/client", { headers: registrarHeaders() });
		expect(registrar.status).toBe(200);
		const registrarBody = await registrar.json();
		const db = await getDB();
		const stored = await db
			.selectFrom("mcp_agent_client")
			.select(["secret_hash"])
			.where("client_id", "=", clientId)
			.executeTakeFirst();
		const audits = await db
			.selectFrom("atrium_audit_event")
			.select(["metadata"])
			.where("org_id", "=", seed.org.id)
			.execute();
		const later = JSON.stringify({ listedBody, registrarBody, stored, audits });
		expect(occurrences(later, secret)).toBe(0);
		expect(later.includes("client_secret")).toBe(false);
		const queueItem = (listedBody.items as Array<Record<string, unknown>>).find(item => item.client_id === clientId);
		expect(queueItem?.client_name).toBe("Once");
		expect(Object.prototype.hasOwnProperty.call(queueItem, "client_secret")).toBe(false);
		expect(Object.prototype.hasOwnProperty.call(registrarBody, "client_secret")).toBe(false);
		expect(Object.prototype.hasOwnProperty.call(registrarBody, "secret")).toBe(false);

		const issued = await testRequest("/api/mcp/oauth/token", {
			method: "POST",
			body: { grant_type: "client_credentials", client_id: clientId, client_secret: secret },
		});
		expect(issued.status).toBe(200);
		const tokenBody = (await issued.json()) as Record<string, unknown>;
		expect(tokenBody.token_type).toBe("Bearer");
		expect(typeof tokenBody.access_token).toBe("string");
		if (typeof tokenBody.access_token === "string") expect(tokenBody.access_token.length).toBeGreaterThan(20);
		expect(occurrences(JSON.stringify(tokenBody), secret)).toBe(0);
		expect(Object.prototype.hasOwnProperty.call(tokenBody, "client_secret")).toBe(false);

		const rejected = await testRequest("/api/mcp/oauth/token", {
			method: "POST",
			body: { grant_type: "client_credentials", client_id: clientId, client_secret: "not-the-client-secret" },
		});
		expect(rejected.status).toBe(401);
		expect((await rejected.json()).code).toBe("AGENT_AUTH_REJECTED");
	});

	test("revoked agent cannot be approved", async () => {
		const seed = await seedOrg();
		const developer = await seedUser(seed.org.id, seed.roles.developer.id);
		await enableRegistration(seed.masterUser.token);
		const registered = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: registrarHeaders(),
			body: { client_name: "Revoked agent", org_id: seed.org.id },
		});
		expect(registered.status).toBe(201);
		const created = (await registered.json()) as { id?: string };
		expect(typeof created.id).toBe("string");
		if (typeof created.id !== "string") return;
		const id = created.id;

		const forbiddenApprove = await testRequest(`/api/mcp/agent-access/${id}/approve`, {
			method: "POST",
			token: developer.token,
		});
		expect(forbiddenApprove.status).toBe(403);
		expect((await forbiddenApprove.json()).code).toBe("AGENT_DCR_FORBIDDEN");
		expect((await agentRow(id))?.approval_status).toBe("pending");

		const forbiddenRevoke = await testRequest(`/api/mcp/agent-access/${id}/revoke`, {
			method: "POST",
			token: developer.token,
		});
		expect(forbiddenRevoke.status).toBe(403);
		expect((await forbiddenRevoke.json()).code).toBe("AGENT_DCR_FORBIDDEN");
		expect((await agentRow(id))?.approval_status).toBe("pending");

		const revoked = await testRequest(`/api/mcp/agent-access/${id}/revoke`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(revoked.status).toBe(200);
		expect((await revoked.json()).approval_status).toBe("revoked");

		const approved = await testRequest(`/api/mcp/agent-access/${id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(approved.status).toBe(409);
		expect((await approved.json()).code).toBe("AGENT_REVOKED");
		expect((await agentRow(id))?.approval_status).toBe("revoked");
		const queue = await testRequest("/api/mcp/agent-access", { token: seed.masterUser.token });
		const item = ((await queue.json()).items as Array<{ id?: string; approval_status?: string; status?: string }>).find(
			entry => entry.id === id,
		);
		expect(item?.approval_status).toBe("revoked");
		expect(item?.status).toBe("revoked");

		const missing = await testRequest(`/api/mcp/agent-access/${randomUUID()}/revoke`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(missing.status).toBe(404);
		expect((await missing.json()).code).toBe("AGENT_NOT_FOUND");

		const missingApprove = await testRequest(`/api/mcp/agent-access/${randomUUID()}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(missingApprove.status).toBe(404);
		expect((await missingApprove.json()).code).toBe("AGENT_NOT_FOUND");
		expect((await agentRow(id))?.approval_status).toBe("revoked");
	});

	test("approve cannot restore a row that was revoked before the update lands", async () => {
		const seed = await seedOrg();
		await enableRegistration(seed.masterUser.token);
		const registered = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: registrarHeaders(),
			body: { client_name: "Race agent", org_id: seed.org.id },
		});
		expect(registered.status).toBe(201);
		const created = (await registered.json()) as { id?: string };
		expect(typeof created.id).toBe("string");
		if (typeof created.id !== "string") return;
		const id = created.id;

		await Promise.all([
			testRequest(`/api/mcp/agent-access/${id}/approve`, {
				method: "POST",
				token: seed.masterUser.token,
			}),
			testRequest(`/api/mcp/agent-access/${id}/revoke`, {
				method: "POST",
				token: seed.masterUser.token,
			}),
		]);
		expect((await agentRow(id))?.approval_status).toBe("revoked");

		const approved = await testRequest(`/api/mcp/agent-access/${id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(approved.status).toBe(409);
		expect((await approved.json()).code).toBe("AGENT_REVOKED");
		expect((await agentRow(id))?.approval_status).toBe("revoked");
	});

	test("execute allows only dcr client create", async () => {
		for (const operation of ["user.create", "dcr:client.delete", ""]) {
			const denied = await testRequest("/api/mcp/oauth/execute", {
				method: "POST",
				headers: registrarHeaders(),
				body: { operation },
			});
			expect(denied.status).toBe(403);
			expect((await denied.json()).code).toBe("ATRIUM_GRANT_DENIED");
		}

		const allowed = await testRequest("/api/mcp/oauth/execute", {
			method: "POST",
			headers: registrarHeaders(),
			body: { operation: "dcr:client.create" },
		});
		expect(allowed.status).toBe(200);
		const allowedBody = await allowed.json();
		expect(allowedBody.allowed).toBe(true);
		expect(allowedBody.grants).toEqual(["dcr:client.create"]);

		const view = await testRequest("/api/mcp/oauth/client", { headers: registrarHeaders() });
		expect(view.status).toBe(200);
		const clientView = await view.json();
		expect(Object.keys(clientView).sort()).toEqual(["client_id", "grants"]);
		expect(clientView.client_id).toBe(config.ATRIUM_AGENT_DCR_CLIENT_ID);
		expect(clientView.grants).toEqual(["dcr:client.create"]);
		expect(Object.prototype.hasOwnProperty.call(clientView, "client_secret")).toBe(false);
		expect(Object.prototype.hasOwnProperty.call(clientView, "secret")).toBe(false);
		expect(occurrences(JSON.stringify(clientView), config.ATRIUM_AGENT_DCR_CLIENT_SECRET)).toBe(0);
	});

	test("a failed name update leaves client_name", async () => {
		const seed = await seedOrg();
		const plainClientId = `plain-${randomUUID()}`;
		const registeredClientId = `reg-${randomUUID()}`;
		const storedClaim = "Original Claim";
		const storedDesk = "Original Desk";
		const plainRow = await insertLinked(seed.org.id, plainClientId, storedClaim, null);
		const registeredRow = await insertLinked(seed.org.id, registeredClientId, storedDesk, storedDesk);

		await withNameWriteFailure([plainRow, registeredRow], async () => {
			await withClientLookup(
				{
					[plainClientId]: { status: 404 },
					[registeredClientId]: { status: 200, body: { client_name: "Atrium Registered" } },
				},
				async () => {
					await AgentClientService.syncAtriumClientName({
						orgId: seed.org.id,
						atriumClientId: plainClientId,
						claimName: "Ignored Claim",
					});
					const bound = await AgentClientService.bindAtriumClient({
						orgId: seed.org.id,
						atriumClientId: registeredClientId,
						clientName: "Ignored Claim",
					});
					expect(bound.client_name).toBe(storedDesk);
				},
			);
		});

		expect((await agentRow(plainRow))?.client_name).toBe(storedClaim);
		expect((await agentRow(plainRow))?.synced_client_name).toBeNull();
		expect((await agentRow(registeredRow))?.client_name).toBe(storedDesk);
		expect((await agentRow(registeredRow))?.synced_client_name).toBe(storedDesk);
	});

	test("an absent atrium name records the stored client_name", async () => {
		const seed = await seedOrg();
		const unstampedId = `stamp-${randomUUID()}`;
		const anchoredId = `anchored-${randomUUID()}`;
		const missingId = `missing-${randomUUID()}`;
		const stored = "Stored Claim";
		const anchored = "Anchored Name";
		const unstamped = await insertLinked(seed.org.id, unstampedId, stored, null);
		const anchoredRow = await insertLinked(seed.org.id, anchoredId, anchored, anchored);

		await withClientLookup(
			{
				[unstampedId]: { status: 404 },
				[anchoredId]: { status: 404 },
				[missingId]: { status: 404 },
			},
			async () => {
				await AgentClientService.syncAtriumClientName({
					orgId: seed.org.id,
					atriumClientId: unstampedId,
					claimName: "Other Claim",
				});
				await AgentClientService.syncAtriumClientName({
					orgId: seed.org.id,
					atriumClientId: anchoredId,
					claimName: "Other Claim",
				});
				await AgentClientService.syncAtriumClientName({
					orgId: seed.org.id,
					atriumClientId: missingId,
					claimName: "Nobody",
				});
			},
		);

		expect((await agentRow(unstamped))?.client_name).toBe(stored);
		expect((await agentRow(unstamped))?.synced_client_name).toBe(stored);
		expect((await agentRow(anchoredRow))?.client_name).toBe(anchored);
		expect((await agentRow(anchoredRow))?.synced_client_name).toBe(anchored);
		expect(await clientCount(seed.org.id)).toBe(2);
	});

	test("a lookup defect keeps the claim name", async () => {
		const seed = await seedOrg();
		const atriumClientId = `clock-${randomUUID()}`;
		const longId = `id-${"b".repeat(90)}`;
		const dirtyId = "\u0007".repeat(90);
		await withClientLookup(
			{ [atriumClientId]: { status: 200, body: { client_name: "Registered Cache" } } },
			async () => {
				await lookupAtriumRegisteredClientName(atriumClientId);
				setAtriumRegisteredNameForTests({
					now: () => {
						throw new Error("clock");
					},
				});
				try {
					const bound = await AgentClientService.bindAtriumClient({
						orgId: seed.org.id,
						atriumClientId,
						clientName: "Claim Fallback",
					});
					expect(bound.client_name).toBe("Claim Fallback");

					const longName = await AgentClientService.bindAtriumClient({
						orgId: seed.org.id,
						atriumClientId: longId,
						clientName: null,
					});
					expect(longName.client_name).toBe(longId.slice(0, 100));

					const dirtyName = await AgentClientService.bindAtriumClient({
						orgId: seed.org.id,
						atriumClientId: dirtyId,
						clientName: null,
					});
					expect(dirtyName.client_name).toBe("Atrium client");
					expect(dirtyName.client_name).not.toMatch(/[\u0000-\u001f\u007f]/);
				} finally {
					resetAtriumRegisteredNameForTests();
				}
			},
		);
	});

	test("registration flag replaces metadata that is not an object", async () => {
		const seed = await seedOrg();
		const db = await getDB();
		await sql`UPDATE orgs SET metadata = '[]'::jsonb WHERE id = ${seed.org.id}`.execute(db);
		await invalidateCache(CacheKeys.org(seed.org.id));
		const updated = await AgentClientService.setRegistrationFlag({
			orgId: seed.org.id,
			roleId: seed.roles.master.id,
			userId: seed.masterUser.id,
			enabled: true,
		});
		expect(updated.ok).toBe(true);
		if (updated.ok) expect(updated.agent_dcr_registration).toBe(true);
		await invalidateCache(CacheKeys.org(seed.org.id));
		const org = await OrgService.getOrg(seed.org.id);
		expect(Array.isArray(org.metadata)).toBe(false);
		expect(agentDcrRegistrationEnabled(org.metadata)).toBe(true);
	});
});
