import { randomUUID } from "node:crypto";

import { generateKeyPair, smartEncrypt } from "@/helpers/key-store";
import { DB } from "@/libs/db";
import { AppError, ForbiddenError, NotFoundError, ValidationError } from "@/libs/errors";
import { KMSClient } from "@/libs/kms/client";
import { getVaultSessionToken } from "@/libs/kms/session-manager";
import { AppService } from "@/services/app.service";
import { AuditLogService } from "@/services/audit_log.service";
import { sealChangeRequestValues } from "@/services/change_request_crypto";
import { EnvService } from "@/services/env.service";
import { EnvTypeService } from "@/services/env_type.service";
import { EnvStorePiTService } from "@/services/env_store_pit.service";
import { PlanLimitService } from "@/services/plan_limit.service";
import { SecretService } from "@/services/secret.service";
import { SecretStorePiTService } from "@/services/secret_store_pit.service";
import type { AgentRecord } from "@/services/mcp/agent-client.service";
import {
	MCP_SECRET_VALUE_FORBIDDEN_CODE,
	MCP_SECRET_VALUE_FORBIDDEN_MESSAGE,
} from "@/services/mcp/mcp-secret-guardrail";

type ChangeKind = "variable" | "secret";
type ChangeOp = "create" | "update" | "delete";

type ChangeInput = {
	kind: ChangeKind;
	op: ChangeOp;
	key: string;
	value?: string;
};

const OPS = { create: "CREATE", update: "UPDATE", delete: "DELETE" } as const;

function schemaFor(kind: ChangeKind, appName: string, envName: string) {
	const command = kind === "variable"
		? "envsync pull"
		: `envsync export --app ${appName} --env ${envName}`;
	return {
		type: "string",
		sensitive: kind === "secret",
		encrypted: true,
		plaintext_command: command,
	};
}

async function namesFor(orgId: string, appId: string, envTypeId: string) {
	const db = await DB.getInstance();
	const app = await db.selectFrom("app").select(["id", "name", "org_id"]).where("id", "=", appId).executeTakeFirst();
	if (!app || app.org_id !== orgId) return null;
	const env = await db
		.selectFrom("env_type")
		.select(["id", "name", "app_id", "org_id"])
		.where("id", "=", envTypeId)
		.executeTakeFirst();
	if (!env || env.org_id !== orgId || env.app_id !== appId) return null;
	return { appName: app.name, envName: env.name };
}

export type LinkedMember = { ok: true; userId: string } | { ok: false; status: 403; error: string; code: string };

const OWNER_REQUIRED: LinkedMember = {
	ok: false,
	status: 403,
	error: "This call has no explicit owner",
	code: "MCP_OWNER_REQUIRED",
};

/**
 * The member a call is tied to. There is no fallback to another org user:
 * a call that cannot be tied to a member is refused. A defined Atrium session
 * with no `sub` has no member and is refused here: the missing claim is never
 * read as a name.
 */
export async function linkedMember(agent: AgentRecord): Promise<LinkedMember> {
	const sub = (agent.atrium?.sub ?? "").trim();
	if (!sub) {
		return OWNER_REQUIRED;
	}
	const db = await DB.getInstance();
	const user = await db
		.selectFrom("users")
		.select("id")
		.where("org_id", "=", agent.org_id)
		.where("auth_service_id", "=", sub)
		.where("is_active", "=", true)
		.executeTakeFirst();
	if (!user) {
		return {
			ok: false,
			status: 403,
			error: "You are not a member of this organization",
			code: "MCP_NOT_A_MEMBER",
		};
	}
	return { ok: true, userId: user.id };
}

function isVaultMissing(error: unknown) {
	if (!error || typeof error !== "object") return false;
	const code = "code" in error ? (error as { code?: unknown }).code : undefined;
	return code === 5 || code === "5" || (error instanceof Error && error.message === "NOT_FOUND");
}

async function vaultCipher(orgId: string, userId: string, entryType: "env" | "secret", appId: string, envTypeId: string, key: string) {
	const kms = await KMSClient.getInstance();
	const session = await getVaultSessionToken(userId, orgId, "vault:read");
	const result = await kms.vaultRead(
		{
			orgId,
			scopeId: appId,
			entryType,
			key,
			envTypeId,
			clientSideDecrypt: false,
		},
		session,
	);
	return result.encryptedValue.toString("base64");
}

function entryView(kind: ChangeKind, key: string, ciphertext: string, appName: string, envName: string, plaintext: boolean) {
	return {
		key,
		ciphertext,
		schema: schemaFor(kind, appName, envName),
		...(plaintext
			? {
				plaintext: false,
				message: "Run the EnvSync CLI command in schema.plaintext_command. This tool does not return the plain value.",
			}
			: {}),
	};
}

async function currentKeys(kind: ChangeKind, orgId: string, appId: string, envTypeId: string) {
	const rows = kind === "variable"
		? await EnvStorePiTService.getCurrentEnvState({ org_id: orgId, app_id: appId, env_type_id: envTypeId })
		: await SecretStorePiTService.getCurrentSecretState({ org_id: orgId, app_id: appId, env_type_id: envTypeId });
	return rows.map(row => row.key);
}

/**
 * The member a write may attribute. An explicit owner is an active member
 * bound to the token subject. A registered agent client is a service identity,
 * not a member, and is never replaced with the earliest org user.
 */
async function actingMember(agent: AgentRecord): Promise<LinkedMember> {
	if (agent.atrium) return linkedMember(agent);
	return OWNER_REQUIRED;
}

/** Active or pending agent client row. Revoked clients are not an identity. */
async function registeredService(agent: AgentRecord): Promise<boolean> {
	if (agent.atrium) return false;
	if (!agent.id || agent.id.startsWith("atrium:")) return false;
	const db = await DB.getInstance();
	const row = await db
		.selectFrom("mcp_agent_client")
		.select("id")
		.where("id", "=", agent.id)
		.where("org_id", "=", agent.org_id)
		.where("approval_status", "!=", "revoked")
		.executeTakeFirst();
	return Boolean(row);
}

/** Same rule as {@link actingMember}, for the tool boundary. */
export async function explicitOwner(agent: AgentRecord): Promise<LinkedMember> {
	return actingMember(agent);
}

export async function readProductEntries(
	kind: ChangeKind,
	agent: AgentRecord,
	appId: string,
	envTypeId: string,
	key: string | null,
	plaintext: boolean,
) {
	const names = await namesFor(agent.org_id, appId, envTypeId);
	if (!names) return { missingProject: true as const };
	const member = await actingMember(agent);
	if (!member.ok) {
		// A registered agent may list its own catalog. It does not open the
		// vault as some other member.
		if (await registeredService(agent)) {
			return { missingProject: false as const, entries: [] as ReturnType<typeof entryView>[] };
		}
		return { refused: true as const, error: member.error, code: member.code };
	}
	const keys = key ? [key] : await currentKeys(kind, agent.org_id, appId, envTypeId);
	if (keys.length === 0) return { missingProject: false as const, entries: [] as ReturnType<typeof entryView>[] };
	const entries = [];
	for (const itemKey of keys) {
		try {
			const ciphertext = await vaultCipher(agent.org_id, member.userId, kind === "variable" ? "env" : "secret", appId, envTypeId, itemKey);
			entries.push(entryView(kind, itemKey, ciphertext, names.appName, names.envName, plaintext));
		} catch (error) {
			if (isVaultMissing(error)) continue;
			// A vault error is returned to the caller. A list never swallows it
			// into a shorter list that hides the failure.
			throw error;
		}
	}
	return { missingProject: false as const, entries };
}

function parseChanges(value: unknown): ChangeInput[] {
	if (!Array.isArray(value) || value.length === 0 || value.length > 50) {
		throw new ValidationError("changes must be an array of 1 to 50 items.", "MCP_CHANGES_INVALID");
	}
	return value.map(item => {
		if (!item || typeof item !== "object" || Array.isArray(item)) {
			throw new ValidationError("Each change must be an object.", "MCP_CHANGES_INVALID");
		}
		const row = item as Record<string, unknown>;
		const kind = row.kind === "variable" || row.kind === "secret" ? row.kind : null;
		const op = row.op === "create" || row.op === "update" || row.op === "delete" ? row.op : null;
		const key = typeof row.key === "string" ? row.key.trim() : "";
		if (!kind || !op || !key) {
			throw new ValidationError("Each change needs kind, op, and key.", "MCP_CHANGES_INVALID");
		}
		if (Object.prototype.hasOwnProperty.call(row, "value")) {
			throw new ValidationError(MCP_SECRET_VALUE_FORBIDDEN_MESSAGE, MCP_SECRET_VALUE_FORBIDDEN_CODE);
		}
		if (op !== "delete") {
			throw new ValidationError(MCP_SECRET_VALUE_FORBIDDEN_MESSAGE, MCP_SECRET_VALUE_FORBIDDEN_CODE);
		}
		return { kind, op, key };
	});
}

/** One pending product change request, authored by the named agent client. Nothing is applied. */
export async function openModifyRequest(
	agent: AgentRecord,
	author: { agentClientId: string; clientName: string; metadata?: Record<string, unknown> },
	appId: string,
	envTypeId: string,
	changes: unknown,
) {
	const parsed = parseChanges(changes);
	// A call with no member is refused before the project lookup, so a fake
	// app id cannot turn a missing owner into a 404.
	const member = await actingMember(agent);
	if (!member.ok) throw new ForbiddenError(member.error, member.code);
	const names = await namesFor(agent.org_id, appId, envTypeId);
	if (!names) throw new NotFoundError("Project", appId);
	await PlanLimitService.assertFeature(agent.org_id, "change_requests");
	if (!author.agentClientId.trim() || !author.clientName.trim()) {
		throw new ValidationError("Change request author is missing.", "MCP_AUTHOR_REQUIRED");
	}
	const userId = member.userId;
	const app = await AppService.getApp({ id: appId });
	const secretCount = parsed.filter(item => item.kind === "secret" && item.op !== "delete").length;
	const publicKey = secretCount > 0 ? await AppService.ensureEncryptionKey(app) : "";
	const db = await DB.getInstance();
	const now = new Date();
	const changeRequestId = randomUUID();
	type ItemRow = {
		id: string;
		change_request_id: string;
		key: string;
		previous_value: string | null;
		proposed_value: string | null;
		operation: (typeof OPS)[ChangeOp];
		created_at: Date;
		updated_at: Date;
	};
	const envItems: ItemRow[] = [];
	const secretItems: ItemRow[] = [];
	for (const change of parsed) {
		const operation = OPS[change.op];
		const existing = change.kind === "variable"
			? await EnvService.getEnv({
				key: change.key, env_type_id: envTypeId, app_id: appId, org_id: agent.org_id, user_id: userId,
			})
			: await SecretService.getSecret({
				key: change.key, env_type_id: envTypeId, app_id: appId, org_id: agent.org_id, user_id: userId,
			});
		const id = randomUUID();
		const proposed = change.op === "delete"
			? null
			: change.kind === "secret"
				? smartEncrypt(change.value ?? "", publicKey)
				: (change.value ?? "");
		const sealed = await sealChangeRequestValues(
			{ orgId: agent.org_id, appId, changeRequestId, itemId: id },
			{ previous: existing?.value ?? null, proposed },
		);
		const row = {
			id,
			change_request_id: changeRequestId,
			key: change.key,
			previous_value: sealed.previous_value,
			proposed_value: sealed.proposed_value,
			operation,
			created_at: now,
			updated_at: now,
		};
		if (change.kind === "variable") envItems.push(row);
		else secretItems.push(row);
	}
	await db.transaction().execute(async trx => {
		await trx.insertInto("change_request").values({
			id: changeRequestId,
			org_id: agent.org_id,
			app_id: appId,
			request_kind: "direct",
			source_env_type_id: null,
			target_env_type_id: envTypeId,
			status: "pending",
			title: "Agent change request",
			message: "Opened by an agent client. Approve it on the dashboard.",
			requested_by_user_id: userId,
			reviewed_by_user_id: null,
			reviewed_at: null,
			applied_at: null,
			rejection_reason: null,
			created_at: now,
			updated_at: now,
		}).execute();
		if (envItems.length > 0) await trx.insertInto("change_request_env_item").values(envItems).execute();
		if (secretItems.length > 0) await trx.insertInto("change_request_secret_item").values(secretItems).execute();
	});
	await AuditLogService.notifyAuditSystem({
		action: "change_request_created",
		org_id: agent.org_id,
		user_id: userId,
		message: "Agent opened a change request.",
		details: {
			change_request_id: changeRequestId,
			app_id: appId,
			env_type_id: envTypeId,
			agent_client_id: author.agentClientId,
			agent_client_name: author.clientName,
			...(author.metadata ? { author_metadata: author.metadata } : {}),
			items: parsed.map(item => ({ kind: item.kind, op: item.op, key: item.key })),
		},
	});
	return {
		change_request_id: changeRequestId,
		status: "pending" as const,
		items: parsed.length,
	};
}

export async function createProject(orgId: string, name: string, description: string) {
	const keys = generateKeyPair();
	const app = await AppService.createApp({
		name,
		org_id: orgId,
		description,
		metadata: {},
		enable_secrets: true,
		is_managed_secret: true,
		public_key: keys.publicKey,
		private_key: keys.privateKey,
	});
	return { id: app.id, name: app.name };
}

export async function updateProject(orgId: string, appId: string, name: string, description: string) {
	const db = await DB.getInstance();
	const app = await db.selectFrom("app").select("id").where("id", "=", appId).where("org_id", "=", orgId).executeTakeFirst();
	if (!app) throw new NotFoundError("Project", appId);
	const patch: { name?: string; description?: string } = {};
	if (name) patch.name = name;
	if (description) patch.description = description;
	await AppService.updateApp(appId, patch);
	return { id: appId, name: name || undefined };
}

export async function deleteProject(orgId: string, appId: string) {
	const db = await DB.getInstance();
	const app = await db.selectFrom("app").select("id").where("id", "=", appId).where("org_id", "=", orgId).executeTakeFirst();
	if (!app) throw new NotFoundError("Project", appId);
	await AppService.deleteApp({ id: appId });
	return { id: appId, deleted: true };
}

export async function createEnvironment(orgId: string, appId: string, name: string, protectedEnv: boolean) {
	const db = await DB.getInstance();
	const app = await db.selectFrom("app").select("id").where("id", "=", appId).where("org_id", "=", orgId).executeTakeFirst();
	if (!app) throw new NotFoundError("Project", appId);
	const created = await EnvTypeService.createEnvType({
		name,
		org_id: orgId,
		app_id: appId,
		color: "#64748b",
		is_default: false,
		is_protected: protectedEnv,
	});
	return { id: created.id, name: created.name, is_protected: created.is_protected };
}

export async function updateEnvironment(orgId: string, envTypeId: string, name: string, protectedEnv: boolean | null) {
	const db = await DB.getInstance();
	const env = await db.selectFrom("env_type").select(["id", "org_id"]).where("id", "=", envTypeId).executeTakeFirst();
	if (!env || env.org_id !== orgId) throw new NotFoundError("Environment", envTypeId);
	const patch: { name?: string; is_protected?: boolean } = {};
	if (name) patch.name = name;
	if (protectedEnv !== null) patch.is_protected = protectedEnv;
	const updated = await EnvTypeService.updateEnvType(envTypeId, patch);
	return { id: updated.id, name: updated.name, is_protected: updated.is_protected };
}

export async function deleteEnvironment(orgId: string, envTypeId: string) {
	const db = await DB.getInstance();
	const env = await db.selectFrom("env_type").select(["id", "org_id"]).where("id", "=", envTypeId).executeTakeFirst();
	if (!env || env.org_id !== orgId) throw new NotFoundError("Environment", envTypeId);
	await EnvTypeService.deleteEnvType(envTypeId);
	return { id: envTypeId, deleted: true };
}

export function platformError(error: unknown): { status: 400 | 403 | 404 | 409 | 422; body: { error: string; code: string } } | null {
	if (!(error instanceof AppError)) return null;
	const status = error.statusCode;
	if (status !== 400 && status !== 403 && status !== 404 && status !== 409 && status !== 422) return null;
	return { status, body: { error: error.message, code: error.code } };
}
