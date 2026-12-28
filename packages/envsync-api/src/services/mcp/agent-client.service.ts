import { randomUUID } from "node:crypto";

import { isUniqueViolation } from "@/helpers/postgres";
import { DB } from "@/libs/db";
import { AuditLogService } from "@/services/audit_log.service";
import { atriumAgentDcrAllows } from "@/services/mcp/atrium-dcr";
import { lookupAtriumRegisteredClientName } from "@/services/mcp/atrium-registered-client";
import { randomSecret, sha256Hex, hashMatches } from "@/services/mcp/crypto";
import { agentDcrRegistrationEnabled, OrgService } from "@/services/org.service";
import { RoleService } from "@/services/role.service";
import { config } from "@/utils/env";

export type AgentRecord = {
	id: string;
	org_id: string;
	client_id: string;
	client_name: string;
	approval_status: "pending" | "approved" | "revoked";
	/**
	 * Set only for an Atrium access-token session. Tool authorization stays on
	 * that token. `oauthClientId` is the CR author's idempotency key, not `id`.
	 */
	atrium?: {
		sub: string;
		oauthClientId: string | null;
		oauthClientName: string | null;
	};
};

const CLIENT_NAME_LIMIT = 80;

/**
 * `source` on the agent access queue:
 * - `atrium_oauth` — row linked to an Atrium OAuth client (`atrium_client_id` set)
 * - `dcr` — created by agent dynamic client registration
 * There is no separate manual registration path.
 *
 * `approval_status` stays `pending` | `approved` | `revoked` for every client.
 * `status` is the same lifecycle with `approved` reported as `active`.
 */
export type AgentAccessSource = "atrium_oauth" | "dcr";

export type AgentAccessListItem = {
	id: string;
	client_id: string;
	client_name: string;
	approval_status: "pending" | "approved" | "revoked";
	kind: "agent_access";
	status: "pending" | "active" | "revoked";
	source: AgentAccessSource;
};

type AtriumAuthorRow = {
	id: string;
	client_name: string;
	synced_client_name: string | null;
	approval_status: string;
};

type AtriumNameChoice = { name: string; fromRegistered: boolean };

function cleanName(value: unknown) {
	if (typeof value !== "string") return null;
	const name = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
	if (!name || name.length > CLIENT_NAME_LIMIT) return null;
	return name;
}

function approvalState(value: string): "pending" | "approved" | "revoked" {
	if (value === "approved" || value === "revoked") return value;
	return "pending";
}

function asRecord(row: {
	id: string;
	org_id: string;
	client_id: string;
	client_name: string;
	approval_status: string;
}): AgentRecord {
	const status = row.approval_status === "approved" || row.approval_status === "revoked" ? row.approval_status : "pending";
	return {
		id: row.id,
		org_id: row.org_id,
		client_id: row.client_id,
		client_name: row.client_name,
		approval_status: status,
	};
}

export class AgentClientService {
	public static async registrationFlag(orgId: string) {
		const org = await OrgService.getOrg(orgId);
		return agentDcrRegistrationEnabled(org.metadata);
	}

	public static async setRegistrationFlag(input: {
		orgId: string;
		roleId: string;
		userId: string;
		enabled: boolean;
	}) {
		const allowed = await RoleService.checkPermission(input.roleId, "can_manage_agent_dcr");
		if (!allowed) {
			return { ok: false as const, status: 403, error: "Only an admin or manager can change agent DCR registration", code: "AGENT_DCR_FORBIDDEN" };
		}
		const org = await OrgService.getOrg(input.orgId);
		const metadata =
			typeof org.metadata === "object" && org.metadata !== null && !Array.isArray(org.metadata)
				? { ...(org.metadata as Record<string, unknown>) }
				: {};
		metadata.agent_dcr_registration = input.enabled;
		await OrgService.updateOrg(input.orgId, { metadata });
		await AuditLogService.notifyAuditSystem({
			action: "org_updated",
			org_id: input.orgId,
			user_id: input.userId,
			message: "Agent DCR registration updated.",
			details: { agent_dcr_registration: input.enabled, policy: "agent_dcr_registration" },
		});
		return { ok: true as const, agent_dcr_registration: input.enabled };
	}

	public static async register(input: { orgId: string; clientName: unknown }) {
		if (!atriumAgentDcrAllows("dcr:client.create")) {
			return { ok: false as const, status: 403, error: "Atrium client is not granted this operation", code: "ATRIUM_GRANT_DENIED" };
		}
		const clientName = cleanName(input.clientName);
		if (!clientName || !input.orgId) {
			return { ok: false as const, status: 400, error: "client_name and org_id are required", code: "AGENT_DCR_INVALID" };
		}
		let org: Awaited<ReturnType<typeof OrgService.getOrg>>;
		try {
			org = await OrgService.getOrg(input.orgId);
		} catch {
			return { ok: false as const, status: 404, error: "Organization was not found", code: "AGENT_DCR_ORG_NOT_FOUND" };
		}
		if (!agentDcrRegistrationEnabled(org.metadata)) {
			return { ok: false as const, status: 403, error: "Agent DCR registration is off", code: "AGENT_DCR_DISABLED" };
		}

		const db = await DB.getInstance();
		const id = randomUUID();
		const clientId = `agent_${randomUUID().replaceAll("-", "")}`;
		const clientSecret = randomSecret();
		const now = new Date();
		await db
			.insertInto("mcp_agent_client")
			.values({
				id,
				org_id: input.orgId,
				client_id: clientId,
				client_name: clientName,
				secret_hash: sha256Hex(clientSecret),
				approval_status: "pending",
				approved_at: null,
				revoked_at: null,
				created_at: now,
				updated_at: now,
			})
			.execute();
		await db
			.insertInto("atrium_audit_event")
			.values({
				id: randomUUID(),
				actor_client_id: config.ATRIUM_AGENT_DCR_CLIENT_ID,
				action: "client.register",
				target_type: "client",
				target_id: clientId,
				org_id: input.orgId,
				metadata: { client_name: clientName, org_id: input.orgId, source: "dcr" },
				created_at: now,
			})
			.execute();

		return {
			ok: true as const,
			id,
			client_id: clientId,
			client_secret: clientSecret,
			client_name: clientName,
			approval_status: "pending" as const,
		};
	}

	public static async issueToken(input: { clientId: string; clientSecret: string }) {
		const db = await DB.getInstance();
		const client = await db
			.selectFrom("mcp_agent_client")
			.select(["id", "secret_hash", "approval_status"])
			.where("client_id", "=", input.clientId)
			.executeTakeFirst();
		if (!client || !hashMatches(input.clientSecret, client.secret_hash)) {
			return { ok: false as const, status: 401, error: "MCP client authentication failed", code: "AGENT_AUTH_REJECTED" };
		}
		if (client.approval_status === "revoked") {
			return { ok: false as const, status: 403, error: "Agent access was revoked", code: "AGENT_REVOKED" };
		}
		const accessToken = randomSecret();
		await db
			.insertInto("mcp_agent_token")
			.values({
				id: randomUUID(),
				agent_client_id: client.id,
				token_hash: sha256Hex(accessToken),
				created_at: new Date(),
				revoked_at: null,
			})
			.execute();
		return { ok: true as const, access_token: accessToken, token_type: "Bearer" as const };
	}

	public static async findByAccessToken(token: string): Promise<AgentRecord | null> {
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("mcp_agent_token")
			.innerJoin("mcp_agent_client", "mcp_agent_client.id", "mcp_agent_token.agent_client_id")
			.select([
				"mcp_agent_client.id as id",
				"mcp_agent_client.org_id as org_id",
				"mcp_agent_client.client_id as client_id",
				"mcp_agent_client.client_name as client_name",
				"mcp_agent_client.approval_status as approval_status",
				"mcp_agent_token.revoked_at as token_revoked_at",
			])
			.where("mcp_agent_token.token_hash", "=", sha256Hex(token))
			.executeTakeFirst();
		if (!row) return null;
		if (row.token_revoked_at || row.approval_status === "revoked") {
			return asRecord({ ...row, approval_status: "revoked" });
		}
		return asRecord(row);
	}

	public static async list(orgId: string): Promise<AgentAccessListItem[]> {
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("mcp_agent_client")
			.select(["id", "client_id", "client_name", "approval_status", "atrium_client_id"])
			.where("org_id", "=", orgId)
			.orderBy("client_name", "asc")
			.execute();
		return rows.map(row => {
			const approval_status = approvalState(row.approval_status);
			return {
				id: row.id,
				client_id: row.client_id,
				client_name: row.client_name,
				approval_status,
				kind: "agent_access" as const,
				status: approval_status === "approved" ? "active" : approval_status,
				source: row.atrium_client_id ? "atrium_oauth" : "dcr",
			};
		});
	}

	public static async approve(input: { id: string; orgId: string; roleId: string }) {
		const allowed = await RoleService.checkPermission(input.roleId, "can_manage_agent_dcr");
		if (!allowed) {
			return { ok: false as const, status: 403, error: "Only an admin or manager can approve agent access", code: "AGENT_DCR_FORBIDDEN" };
		}
		const db = await DB.getInstance();
		const current = await db
			.selectFrom("mcp_agent_client")
			.select(["id", "approval_status"])
			.where("id", "=", input.id)
			.where("org_id", "=", input.orgId)
			.executeTakeFirst();
		if (!current) {
			return { ok: false as const, status: 404, error: "Agent was not found", code: "AGENT_NOT_FOUND" };
		}
		if (current.approval_status === "revoked") {
			return { ok: false as const, status: 409, error: "Revoked agent access cannot be restored here", code: "AGENT_REVOKED" };
		}
		if (current.approval_status !== "pending") {
			return { ok: true as const, id: current.id, approval_status: "approved" as const, kind: "agent_access" as const };
		}
		const now = new Date();
		const updated = await db
			.updateTable("mcp_agent_client")
			.set({ approval_status: "approved", approved_at: now, updated_at: now })
			.where("id", "=", current.id)
			.where("org_id", "=", input.orgId)
			.where("approval_status", "=", "pending")
			.executeTakeFirst();
		if (Number(updated.numUpdatedRows ?? 0) > 0) {
			return { ok: true as const, id: current.id, approval_status: "approved" as const, kind: "agent_access" as const };
		}
		const latest = await db
			.selectFrom("mcp_agent_client")
			.select(["id", "approval_status"])
			.where("id", "=", current.id)
			.where("org_id", "=", input.orgId)
			.executeTakeFirst();
		if (!latest) {
			return { ok: false as const, status: 404, error: "Agent was not found", code: "AGENT_NOT_FOUND" };
		}
		if (latest.approval_status === "revoked") {
			return { ok: false as const, status: 409, error: "Revoked agent access cannot be restored here", code: "AGENT_REVOKED" };
		}
		return { ok: true as const, id: latest.id, approval_status: "approved" as const, kind: "agent_access" as const };
	}

	public static async revoke(input: { id: string; orgId: string; roleId: string }) {
		const allowed = await RoleService.checkPermission(input.roleId, "can_manage_agent_dcr");
		if (!allowed) {
			return { ok: false as const, status: 403, error: "Only an admin or manager can revoke agent access", code: "AGENT_DCR_FORBIDDEN" };
		}
		const db = await DB.getInstance();
		const current = await db
			.selectFrom("mcp_agent_client")
			.select(["id"])
			.where("id", "=", input.id)
			.where("org_id", "=", input.orgId)
			.executeTakeFirst();
		if (!current) {
			return { ok: false as const, status: 404, error: "Agent was not found", code: "AGENT_NOT_FOUND" };
		}
		const now = new Date();
		await db
			.updateTable("mcp_agent_client")
			.set({ approval_status: "revoked", revoked_at: now, updated_at: now })
			.where("id", "=", current.id)
			.execute();
		await db
			.updateTable("mcp_agent_token")
			.set({ revoked_at: now })
			.where("agent_client_id", "=", current.id)
			.where("revoked_at", "is", null)
			.execute();
		return { ok: true as const, id: current.id, approval_status: "revoked" as const, kind: "agent_access" as const };
	}

	/**
	 * Updates the stored display name when the row already exists.
	 * Does not insert. Lookup failure leaves the stored name unchanged.
	 */
	public static async syncAtriumClientName(input: {
		orgId: string;
		atriumClientId: string;
		claimName: string | null;
	}) {
		const current = await AgentClientService.findAtriumLinked(input.orgId, input.atriumClientId);
		if (!current) return;
		const choice = await AgentClientService.chooseAtriumName(input.atriumClientId, input.claimName);
		await AgentClientService.refreshStoredName(input.orgId, input.atriumClientId, current, choice);
	}

	/**
	 * Links an Atrium OAuth client to one agent-client row in the bound org.
	 * The row stays pending, matching DCR registration. No client secret is
	 * returned, and the change request itself is not approved here.
	 * A revoked row is not replaced.
	 * Name order is the registered Atrium `client_name`, then the token claim,
	 * then the OAuth client id. A later registered name replaces the stored
	 * name unless `client_name` no longer matches `synced_client_name`.
	 */
	public static async resolveAtriumAuthor(input: {
		orgId: string;
		atriumClientId: string;
		clientName: string | null;
	}) {
		const choice = await AgentClientService.chooseAtriumName(input.atriumClientId, input.clientName);
		for (let attempt = 0; attempt < 2; attempt += 1) {
			const current = await AgentClientService.findAtriumLinked(input.orgId, input.atriumClientId);
			if (current) {
				const refreshed = await AgentClientService.refreshStoredName(
					input.orgId,
					input.atriumClientId,
					current,
					choice,
				);
				return AgentClientService.asAtriumAuthor(refreshed);
			}
			const inserted = await AgentClientService.insertAtriumLinked(input.orgId, input.atriumClientId, choice.name);
			if (inserted) return AgentClientService.asAtriumAuthor(inserted);
		}
		const raced = await AgentClientService.findAtriumLinked(input.orgId, input.atriumClientId);
		if (!raced) throw new Error("Atrium agent client was not stored");
		const refreshed = await AgentClientService.refreshStoredName(
			input.orgId,
			input.atriumClientId,
			raced,
			choice,
		);
		return AgentClientService.asAtriumAuthor(refreshed);
	}

	private static async chooseAtriumName(atriumClientId: string, claimName: string | null): Promise<AtriumNameChoice> {
		try {
			const lookedUp = await lookupAtriumRegisteredClientName(atriumClientId);
			if (lookedUp.kind === "registered") {
				const registered = cleanName(lookedUp.name);
				if (registered) return { name: registered, fromRegistered: true };
			}
		} catch {
			// Fall through. Auth and writes must not wait on a lookup defect.
		}
		return { name: authorName(claimName, atriumClientId), fromRegistered: false };
	}

	/**
	 * A name an operator changed by hand is `client_name !== synced_client_name`.
	 * Rows written before `synced_client_name` existed cannot be told apart, so a
	 * registered name is applied and then tracked.
	 * A failed lookup does not replace a name already stored.
	 */
	private static async refreshStoredName(
		orgId: string,
		atriumClientId: string,
		row: AtriumAuthorRow,
		choice: AtriumNameChoice,
	): Promise<AtriumAuthorRow> {
		const manual = row.synced_client_name != null && row.synced_client_name !== row.client_name;
		if (manual) return row;
		if (!choice.fromRegistered) {
			if (row.synced_client_name != null) return row;
			try {
				const db = await DB.getInstance();
				await db
					.updateTable("mcp_agent_client")
					.set({ synced_client_name: row.client_name, updated_at: new Date() })
					.where("id", "=", row.id)
					.where("org_id", "=", orgId)
					.where("atrium_client_id", "=", atriumClientId)
					.execute();
			} catch {
				return row;
			}
			return { ...row, synced_client_name: row.client_name };
		}
		if (row.client_name === choice.name && row.synced_client_name === choice.name) return row;
		try {
			const db = await DB.getInstance();
			await db
				.updateTable("mcp_agent_client")
				.set({ client_name: choice.name, synced_client_name: choice.name, updated_at: new Date() })
				.where("id", "=", row.id)
				.where("org_id", "=", orgId)
				.where("atrium_client_id", "=", atriumClientId)
				.execute();
		} catch {
			return row;
		}
		return { ...row, client_name: choice.name, synced_client_name: choice.name };
	}

	private static async findAtriumLinked(orgId: string, atriumClientId: string) {
		const db = await DB.getInstance();
		return db
			.selectFrom("mcp_agent_client")
			.select(["id", "client_name", "synced_client_name", "approval_status"])
			.where("org_id", "=", orgId)
			.where("atrium_client_id", "=", atriumClientId)
			.executeTakeFirst();
	}

	private static async insertAtriumLinked(orgId: string, atriumClientId: string, clientName: string) {
		const db = await DB.getInstance();
		const now = new Date();
		const id = randomUUID();
		try {
			await db
				.insertInto("mcp_agent_client")
				.values({
					id,
					org_id: orgId,
					client_id: `agent_${randomUUID().replaceAll("-", "")}`,
					client_name: clientName,
					synced_client_name: clientName,
					// Unrecoverable. This row cannot sign in with client_credentials.
					secret_hash: sha256Hex(randomSecret()),
					approval_status: "pending",
					approved_at: null,
					revoked_at: null,
					created_at: now,
					updated_at: now,
					atrium_client_id: atriumClientId,
				})
				.execute();
			return { id, client_name: clientName, synced_client_name: clientName, approval_status: "pending" };
		} catch (error) {
			if (!isUniqueViolation(error)) throw error;
			return null;
		}
	}

	private static asAtriumAuthor(row: { id: string; client_name: string; approval_status: string }) {
		if (row.approval_status === "revoked") {
			return {
				ok: false as const,
				status: 403 as const,
				error: "Agent access was revoked",
				code: "AGENT_REVOKED" as const,
			};
		}
		const approval_status = row.approval_status === "approved" ? ("approved" as const) : ("pending" as const);
		return { ok: true as const, id: row.id, client_name: row.client_name, approval_status };
	}
}

function authorName(clientName: string | null, atriumClientId: string) {
	const named = cleanName(clientName);
	if (named) return named;
	return (
		cleanName(atriumClientId) ??
		cleanName(atriumClientId.slice(0, CLIENT_NAME_LIMIT)) ??
		atriumClientId.slice(0, CLIENT_NAME_LIMIT)
	);
}
