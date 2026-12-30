import { randomUUID } from "node:crypto";

import { DB } from "@/libs/db";
import { AppError, BusinessRuleError, ForbiddenError, NotFoundError, ValidationError } from "@/libs/errors";
import { KMSClient } from "@/libs/kms/client";
import { getVaultSessionToken } from "@/libs/kms/session-manager";
import { OrgService } from "@/services/org.service";
import { RoleService } from "@/services/role.service";
import { VaultEntryService } from "@/services/vault_entry.service";
import { config } from "@/utils/env";

import { AuditLogService } from "./audit_log.service";
import { EntitlementService } from "./entitlement.service";
import { assertLiveFeatureFlag } from "./feature-flag-guard";
import {
	isTokenVaultEnvName,
	scrubSecrets,
	TOKEN_VAULT_SCOPE_ID,
	TOKEN_VAULT_STUB,
	tokenVaultExecEnabled,
	tokenVaultProcessEnabled,
} from "./token-vault.contract";
import { runReferenceChild } from "./token-vault.exec";
import { tokenVaultLog } from "./token-vault.log";

/** Org metadata key. Unset means non-protected requests may auto-approve. */
export const TOKEN_VAULT_AUTO_APPROVE_METADATA = "token_vault_auto_approve_non_protected";

export function readAutoApproveNonProtected(metadata: Record<string, unknown> | null | undefined): boolean {
	const value = metadata?.[TOKEN_VAULT_AUTO_APPROVE_METADATA];
	if (typeof value === "boolean") return value;
	return true;
}

function optionalScopeId(value: string | null | undefined): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : null;
}

export type TokenVaultCaller = {
	userId: string;
	orgId: string;
	authType: string;
	directoryUserId?: string;
	clientId?: string;
	deviceJkt?: string;
	/** null when the token has no scope claim. */
	scopes?: string[] | null;
	consentSelected?: boolean;
	/** Set when the Atrium token carries a live step-up elevation. */
	elevatedUntil?: Date | null;
	/** Set for Agent Vault machine callers; policy replaces role and step-up checks. */
	machineIdentityId?: string;
};

export type TokenVaultFlags = {
	process_enabled: boolean;
	org_enabled: boolean;
	enabled: boolean;
	auto_approve_non_protected: boolean;
	/** Locked. Protected env types always wait for a person. */
	protected_requires_approval: true;
};

export type TokenVaultSettingsUpdate = {
	enabled?: boolean;
	auto_approve_non_protected?: boolean;
};

/** Enabling or loosening Token Vault requires `agentic_vault`. Disable/tighten does not. */
export function tokenVaultSettingsWriteRequiresFlag(input: TokenVaultSettingsUpdate): boolean {
	return input.enabled === true || input.auto_approve_non_protected === true;
}

export type TokenVaultPublicItem = {
	reference: string;
	name: string;
	kind: "standing" | "session" | "llm_request";
	status: "active" | "pending_collection";
	stub: typeof TOKEN_VAULT_STUB;
};

export type TokenVaultRequestView = {
	reference: string;
	name: string;
	secret_name: string;
	agent_label: string;
	app_id: string | null;
	app_name: string;
	env_type_id: string | null;
	environment_type: string;
	protected: boolean | null;
	session_id: string;
	status: "active" | "pending_collection";
	kind: "standing" | "session" | "llm_request";
	stub: typeof TOKEN_VAULT_STUB;
};

type ReferenceRow = {
	id: string;
	org_id: string;
	kind: "standing" | "session" | "llm_request";
	name: string;
	app_id: string | null;
	env_type_id: string | null;
	env_key: string | null;
	session_id: string | null;
	status: "active" | "pending_collection";
	created_by: string;
};

// Dashboard sessions stay on jwt, saml, and oidc. A CLI session is a machine
// principal and may call only when its session device row is active.
const HUMAN_AUTH = new Set(["jwt", "saml", "oidc"]);

function toPublic(row: ReferenceRow): TokenVaultPublicItem {
	return {
		reference: row.id,
		name: row.name,
		kind: row.kind,
		status: row.status,
		stub: TOKEN_VAULT_STUB,
	};
}

function keyInPath(key: string, prefix: string | null): boolean {
	if (!prefix || prefix === "/") return true;
	const normalized = prefix.replace(/^\//, "").replace(/\/$/, "");
	if (!normalized) return true;
	return key === normalized || key.startsWith(`${normalized}/`);
}

function assertNameIsNotValue(name: string, value: string | undefined) {
	if (value && (name === value || name.includes(value))) {
		throw new ValidationError("Token vault name must not contain the stored material.", "TOKEN_VAULT_NAME_REJECTED");
	}
}

export class TokenVaultService {
	/**
	 * API keys are rejected here. Service tokens are rejected by the route
	 * allowlist before this runs. CLI devices must already be active.
	 */
	public static async assertPrincipal(caller: TokenVaultCaller) {
		if (!HUMAN_AUTH.has(caller.authType) || !(await this.cliDeviceApproved(caller))) {
			tokenVaultLog(`principal rejected auth_type=${caller.authType || "missing"}`, "info");
			throw new ForbiddenError(
				"Token vault tools are not available for this principal.",
				"TOKEN_VAULT_PRINCIPAL_DENIED",
			);
		}
	}

	private static async cliDeviceApproved(caller: TokenVaultCaller) {
		if (caller.clientId !== config.ATRIUM_CLI_CLIENT_ID) return true;
		if (!caller.directoryUserId || !caller.deviceJkt) return false;
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("session_devices")
			.select(["approval_status"])
			.where("directory_user_id", "=", caller.directoryUserId)
			.where("jkt", "=", caller.deviceJkt)
			.where("client_id", "=", config.ATRIUM_CLI_CLIENT_ID)
			.where("revoked_at", "is", null)
			.executeTakeFirst();
		if (!row) return false;
		return row.approval_status !== "pending";
	}

	public static async readFlags(orgId: string): Promise<TokenVaultFlags> {
		const org = await OrgService.getOrg(orgId);
		const orgEnabled = org.metadata?.token_vault_enabled === true;
		const processEnabled = tokenVaultProcessEnabled();
		return {
			process_enabled: processEnabled,
			org_enabled: orgEnabled,
			enabled: processEnabled && orgEnabled,
			auto_approve_non_protected: readAutoApproveNonProtected(org.metadata),
			protected_requires_approval: true,
		};
	}

	public static async assertEnabled(orgId: string) {
		const flags = await this.readFlags(orgId);
		if (!flags.enabled) {
			tokenVaultLog(`token vault disabled org=${orgId}`, "info");
			throw new ForbiddenError("Token vault is disabled.", "TOKEN_VAULT_DISABLED");
		}
		return flags;
	}

	public static async userHasPermission(
		userId: string,
		orgId: string,
		permission: "toggle_token_vault" | "configure_token_vault",
	) {
		const db = await DB.getInstance();
		const user = await db
			.selectFrom("users")
			.select("role_id")
			.where("id", "=", userId)
			.where("org_id", "=", orgId)
			.executeTakeFirst();
		if (!user) return false;

		const teamRoles = await db
			.selectFrom("team_members")
			.innerJoin("teams", "teams.id", "team_members.team_id")
			.select("teams.role_id as role_id")
			.where("team_members.user_id", "=", userId)
			.where("teams.org_id", "=", orgId)
			.execute();

		const roleIds = [user.role_id, ...teamRoles.map(row => row.role_id).filter((id): id is string => Boolean(id))];
		for (const roleId of roleIds) {
			try {
				if (await RoleService.checkPermission(roleId, permission)) return true;
			} catch {
				continue;
			}
		}
		return false;
	}

	private static async assertPermission(
		caller: TokenVaultCaller,
		permission: "toggle_token_vault" | "configure_token_vault",
	) {
		const allowed = await this.userHasPermission(caller.userId, caller.orgId, permission);
		if (!allowed) {
			tokenVaultLog(`permission denied ${permission} org=${caller.orgId}`, "info");
			throw new ForbiddenError("You do not have permission to perform this action.", "TOKEN_VAULT_FORBIDDEN");
		}
	}

	public static async setEnabled(caller: TokenVaultCaller, enabled: boolean): Promise<TokenVaultFlags> {
		return this.updateSettings(caller, { enabled });
	}

	/**
	 * Partial update. Omitted fields stay as they are.
	 * `enabled` still requires `toggle_token_vault`.
	 * `auto_approve_non_protected` requires `configure_token_vault`.
	 * A request that includes both is applied only when every included field is allowed.
	 * Protected human approval is not a stored setting.
	 */
	public static async updateSettings(
		caller: TokenVaultCaller,
		input: TokenVaultSettingsUpdate,
	): Promise<TokenVaultFlags> {
		await this.assertPrincipal(caller);
		const setEnabledFlag = input.enabled !== undefined;
		const setPolicy = input.auto_approve_non_protected !== undefined;
		if (!setEnabledFlag && !setPolicy) {
			throw new ValidationError("No token vault settings were provided.", "VALIDATION_ERROR");
		}
		if (tokenVaultSettingsWriteRequiresFlag(input)) {
			await assertLiveFeatureFlag({ orgId: caller.orgId, userId: caller.userId, flag: "agentic_vault" });
			await EntitlementService.assertOrgFeature(caller.orgId, "agentic_vault");
		}
		if (setEnabledFlag && !tokenVaultProcessEnabled()) {
			tokenVaultLog(`toggle ignored while process gate is off org=${caller.orgId}`, "info");
			throw new ForbiddenError("Token vault is disabled.", "TOKEN_VAULT_DISABLED");
		}
		if (setEnabledFlag) await this.assertPermission(caller, "toggle_token_vault");
		if (setPolicy) await this.assertPermission(caller, "configure_token_vault");

		const org = await OrgService.getOrg(caller.orgId);
		const metadata: Record<string, unknown> = { ...(org.metadata ?? {}) };
		if (setEnabledFlag) metadata.token_vault_enabled = input.enabled;
		if (setPolicy) metadata[TOKEN_VAULT_AUTO_APPROVE_METADATA] = input.auto_approve_non_protected;
		await OrgService.updateOrg(caller.orgId, { metadata });

		if (setEnabledFlag) {
			await AuditLogService.notifyAuditSystem({
				action: "token_vault_toggled",
				org_id: caller.orgId,
				user_id: caller.userId,
				message: input.enabled ? "Token vault enabled." : "Token vault disabled.",
				details: { enabled: input.enabled },
			});
			tokenVaultLog(`token vault toggled org=${caller.orgId} enabled=${input.enabled}`, "info");
		}
		if (setPolicy) {
			await AuditLogService.notifyAuditSystem({
				action: "token_vault_approval_policy_updated",
				org_id: caller.orgId,
				user_id: caller.userId,
				message: "Token vault approval policy updated.",
				details: { auto_approve_non_protected: input.auto_approve_non_protected === true },
			});
			tokenVaultLog(
				`token vault approval policy updated org=${caller.orgId} auto_approve_non_protected=${input.auto_approve_non_protected === true}`,
				"info",
			);
		}
		return this.readFlags(caller.orgId);
	}

	public static async addAttachment(
		caller: TokenVaultCaller,
		input: { app_id: string; env_type_id?: string | null; path_prefix?: string | null },
	) {
		await this.assertPrincipal(caller);
		await this.assertEnabled(caller.orgId);
		await this.assertPermission(caller, "configure_token_vault");

		const db = await DB.getInstance();
		const app = await db
			.selectFrom("app")
			.select(["id", "org_id"])
			.where("id", "=", input.app_id)
			.executeTakeFirst();
		if (!app || app.org_id !== caller.orgId) {
			throw new ForbiddenError("Application is not in this organization.", "TOKEN_VAULT_SCOPE_DENIED");
		}
		if (input.env_type_id) {
			const envType = await db
				.selectFrom("env_type")
				.select(["id", "org_id", "app_id"])
				.where("id", "=", input.env_type_id)
				.executeTakeFirst();
			if (!envType || envType.org_id !== caller.orgId || envType.app_id !== input.app_id) {
				throw new ForbiddenError("Environment is not in this organization.", "TOKEN_VAULT_SCOPE_DENIED");
			}
		}

		const pathPrefix = input.path_prefix?.trim() ? input.path_prefix.trim() : null;
		const id = randomUUID();
		const now = new Date();
		await db
			.insertInto("token_vault_attachment")
			.values({
				id,
				org_id: caller.orgId,
				app_id: input.app_id,
				env_type_id: input.env_type_id ?? null,
				path_prefix: pathPrefix,
				created_by: caller.userId,
				created_at: now,
				updated_at: now,
			})
			.execute();

		await AuditLogService.notifyAuditSystem({
			action: "token_vault_attachment_changed",
			org_id: caller.orgId,
			user_id: caller.userId,
			message: "Token vault attachment updated.",
			details: {
				attachment_id: id,
				app_id: input.app_id,
				env_type_id: input.env_type_id ?? null,
				path_prefix: pathPrefix,
			},
		});
		tokenVaultLog(`attachment created org=${caller.orgId} attachment=${id}`, "info");
		return {
			id,
			app_id: input.app_id,
			env_type_id: input.env_type_id ?? null,
			path_prefix: pathPrefix,
		};
	}

	private static async loadReference(id: string): Promise<ReferenceRow | undefined> {
		const db = await DB.getInstance();
		return db
			.selectFrom("token_vault_reference")
			.selectAll()
			.where("id", "=", id)
			.executeTakeFirst() as Promise<ReferenceRow | undefined>;
	}

	private static async requireOwnReference(caller: TokenVaultCaller, id: string) {
		const row = await this.loadReference(id);
		if (!row) {
			tokenVaultLog(`missing reference ${id}`, "info");
			throw new NotFoundError("Token vault reference", id);
		}
		if (row.org_id !== caller.orgId) {
			tokenVaultLog(`cross-tenant reference ${id}`, "info");
			throw new ForbiddenError(
				"Token vault reference is not in this organization.",
				"TOKEN_VAULT_CROSS_TENANT",
			);
		}
		return row;
	}

	public static async readReference(caller: TokenVaultCaller, id: string): Promise<TokenVaultPublicItem> {
		await this.assertPrincipal(caller);
		await this.assertEnabled(caller.orgId);
		const row = await this.requireOwnReference(caller, id);
		tokenVaultLog(`read reference ${row.id}`, "info");
		return toPublic(row);
	}

	public static async listReferences(
		caller: TokenVaultCaller,
		filter: { app_id?: string; env_type_id?: string; session_id?: string } = {},
	): Promise<TokenVaultPublicItem[]> {
		await this.assertPrincipal(caller);
		await this.assertEnabled(caller.orgId);
		await this.syncStandingReferences(caller, filter);

		const db = await DB.getInstance();
		const rows = (await db
			.selectFrom("token_vault_reference")
			.selectAll()
			.where("org_id", "=", caller.orgId)
			.execute()) as ReferenceRow[];
		const items = rows
			.filter(row => {
				if (row.kind !== "standing") {
					return Boolean(filter.session_id) && row.session_id === filter.session_id;
				}
				if (filter.app_id && row.app_id !== filter.app_id) return false;
				if (filter.env_type_id && row.env_type_id !== filter.env_type_id) return false;
				return true;
			})
			.map(toPublic);
		tokenVaultLog(`listed references org=${caller.orgId} count=${items.length}`, "info");
		return items;
	}

	private static async syncStandingReferences(
		caller: TokenVaultCaller,
		filter: { app_id?: string; env_type_id?: string },
	) {
		const db = await DB.getInstance();
		let attachments = await db
			.selectFrom("token_vault_attachment")
			.selectAll()
			.where("org_id", "=", caller.orgId)
			.execute();
		if (filter.app_id) attachments = attachments.filter(row => row.app_id === filter.app_id);

		for (const attachment of attachments) {
			let envTypeIds: string[] = [];
			if (attachment.env_type_id) {
				envTypeIds = [attachment.env_type_id];
			} else {
				const envTypes = await db
					.selectFrom("env_type")
					.select("id")
					.where("org_id", "=", caller.orgId)
					.where("app_id", "=", attachment.app_id)
					.execute();
				envTypeIds = envTypes.map(row => row.id);
			}
			if (filter.env_type_id) envTypeIds = envTypeIds.filter(id => id === filter.env_type_id);

			for (const envTypeId of envTypeIds) {
				const kms = await KMSClient.getInstance();
				const sessionToken = await getVaultSessionToken(caller.userId, caller.orgId, "vault:read");
				const entries = await kms.vaultList(
					caller.orgId,
					attachment.app_id,
					"env",
					envTypeId,
					sessionToken,
				);
				for (const entry of entries) {
					if (!keyInPath(entry.key, attachment.path_prefix)) continue;
					await this.ensureStandingReference(caller, {
						appId: attachment.app_id,
						envTypeId,
						envKey: entry.key,
					});
				}
			}
		}
	}

	private static async ensureStandingReference(
		caller: TokenVaultCaller,
		input: { appId: string; envTypeId: string; envKey: string },
	) {
		const db = await DB.getInstance();
		const existing = await db
			.selectFrom("token_vault_reference")
			.selectAll()
			.where("org_id", "=", caller.orgId)
			.where("kind", "=", "standing")
			.where("app_id", "=", input.appId)
			.where("env_type_id", "=", input.envTypeId)
			.where("env_key", "=", input.envKey)
			.executeTakeFirst();
		if (existing) return existing;

		const now = new Date();
		const id = randomUUID();
		try {
			await db
				.insertInto("token_vault_reference")
				.values({
					id,
					org_id: caller.orgId,
					kind: "standing",
					name: input.envKey,
					app_id: input.appId,
					env_type_id: input.envTypeId,
					env_key: input.envKey,
					session_id: null,
					status: "active",
					created_by: caller.userId,
					created_at: now,
					updated_at: now,
				})
				.execute();
		} catch (error) {
			const again = await db
				.selectFrom("token_vault_reference")
				.selectAll()
				.where("org_id", "=", caller.orgId)
				.where("kind", "=", "standing")
				.where("app_id", "=", input.appId)
				.where("env_type_id", "=", input.envTypeId)
				.where("env_key", "=", input.envKey)
				.executeTakeFirst();
			if (again) return again;
			throw error;
		}
		return { id };
	}

	/**
	 * Opens a collection reference.
	 * Protected env types always stay pending_collection.
	 * A request with no env_type_id cannot be classified and stays pending_collection.
	 * Non-protected requests become active only when auto-approve is on and standing
	 * vault material already exists for that app, env type, and name.
	 * Missing material stays pending_collection. This path does not create a secret.
	 */
	public static async requestSecret(
		caller: TokenVaultCaller,
		input: {
			name: string;
			session_id: string;
			value?: unknown;
			app_id?: string | null;
			env_type_id?: string | null;
		},
	): Promise<TokenVaultPublicItem> {
		await this.assertPrincipal(caller);
		await this.assertEnabled(caller.orgId);
		if (input.value !== undefined) {
			tokenVaultLog(`rejected value field on token vault request org=${caller.orgId}`, "info");
			throw new ValidationError(
				"Token vault does not accept a value from this client.",
				"TOKEN_VAULT_VALUE_REJECTED",
			);
		}
		const name = input.name?.trim();
		if (!name) throw new ValidationError("A name is required.", "VALIDATION_ERROR");
		if (!input.session_id) throw new ValidationError("A session id is required.", "VALIDATION_ERROR");

		const decision = await this.decideCollection(
			caller,
			name,
			optionalScopeId(input.app_id),
			optionalScopeId(input.env_type_id),
		);
		const db = await DB.getInstance();
		const now = new Date();
		const id = randomUUID();
		await db
			.insertInto("token_vault_reference")
			.values({
				id,
				org_id: caller.orgId,
				kind: "llm_request",
				name,
				app_id: decision.appId,
				env_type_id: decision.envTypeId,
				env_key: decision.envKey,
				session_id: input.session_id,
				status: decision.status,
				created_by: caller.userId,
				created_at: now,
				updated_at: now,
			})
			.execute();
		tokenVaultLog(`opened collection reference ${id} status=${decision.status}`, "info");
		return {
			reference: id,
			name,
			kind: "llm_request",
			status: decision.status,
			stub: TOKEN_VAULT_STUB,
		};
	}

	/**
	 * Protected env types always need a person.
	 * No env type means the request cannot be classified, so it stays pending.
	 * Auto-approve binds app_id to the env type's app when the client omitted it,
	 * so a later read can use the standing vault entry. Pending rows store app_id
	 * only when the client sent it.
	 */
	private static async decideCollection(
		caller: TokenVaultCaller,
		name: string,
		appId: string | null,
		envTypeId: string | null,
	): Promise<{
		status: "active" | "pending_collection";
		appId: string | null;
		envTypeId: string | null;
		envKey: string | null;
	}> {
		const scope = await this.resolveRequestScope(caller, appId, envTypeId);
		const pending = {
			status: "pending_collection" as const,
			appId: scope.suppliedAppId,
			envTypeId: scope.envTypeId,
			envKey: null,
		};
		if (scope.isProtected !== false || !scope.envTypeId || !scope.materialAppId) return pending;
		const flags = await this.readFlags(caller.orgId);
		if (!flags.auto_approve_non_protected) return pending;
		const exists = await this.hasStandingMaterial(caller, scope.materialAppId, scope.envTypeId, name);
		if (!exists) return pending;
		return {
			status: "active",
			appId: scope.materialAppId,
			envTypeId: scope.envTypeId,
			envKey: name,
		};
	}

	private static async resolveRequestScope(caller: TokenVaultCaller, appId: string | null, envTypeId: string | null) {
		const db = await DB.getInstance();
		if (appId) {
			const app = await db
				.selectFrom("app")
				.select(["id", "org_id"])
				.where("id", "=", appId)
				.executeTakeFirst();
			if (!app || app.org_id !== caller.orgId) {
				throw new ForbiddenError("Application is not in this organization.", "TOKEN_VAULT_SCOPE_DENIED");
			}
		}
		if (!envTypeId) {
			return { suppliedAppId: appId, envTypeId: null, isProtected: null, materialAppId: null };
		}
		const envType = await db
			.selectFrom("env_type")
			.select(["id", "org_id", "app_id", "is_protected"])
			.where("id", "=", envTypeId)
			.executeTakeFirst();
		if (!envType || envType.org_id !== caller.orgId) {
			throw new ForbiddenError("Environment is not in this organization.", "TOKEN_VAULT_SCOPE_DENIED");
		}
		if (appId && envType.app_id !== appId) {
			throw new ForbiddenError("Environment is not in this organization.", "TOKEN_VAULT_SCOPE_DENIED");
		}
		return {
			suppliedAppId: appId,
			envTypeId,
			isProtected: envType.is_protected === true,
			materialAppId: appId ?? envType.app_id,
		};
	}

	private static async hasStandingMaterial(
		caller: TokenVaultCaller,
		appId: string,
		envTypeId: string,
		key: string,
	) {
		try {
			const value = await this.readStandingMaterial(caller, { appId, envTypeId, key });
			return typeof value === "string" && value.length > 0;
		} catch (error) {
			if (error instanceof AppError) throw error;
			tokenVaultLog(`standing material lookup failed org=${caller.orgId}`, "error");
			throw new BusinessRuleError(
				"Token vault could not check existing material.",
				422,
				"TOKEN_VAULT_LOOKUP_FAILED",
			);
		}
	}

	/** Env vault first, then secret vault. Does not create material. */
	private static async readStandingMaterial(
		caller: TokenVaultCaller,
		input: { appId: string; envTypeId: string; key: string },
	): Promise<string | undefined> {
		const query = {
			key: input.key,
			env_type_id: input.envTypeId,
			app_id: input.appId,
			org_id: caller.orgId,
			user_id: caller.userId,
		};
		const env = await VaultEntryService.get("env", query);
		if (typeof env?.value === "string" && env.value.length > 0) return env.value;
		const secret = await VaultEntryService.get("secret", query);
		if (typeof secret?.value === "string" && secret.value.length > 0) return secret.value;
		return undefined;
	}

	public static async storeCollection(caller: TokenVaultCaller, id: string, value: string) {
		await this.assertPrincipal(caller);
		await this.assertEnabled(caller.orgId);
		await this.assertPermission(caller, "configure_token_vault");
		if (!value) throw new ValidationError("A value is required.", "VALIDATION_ERROR");

		const row = await this.requireOwnReference(caller, id);
		if (row.kind === "standing") {
			throw new BusinessRuleError(
				"Standing environment values use the existing change paths.",
				422,
				"TOKEN_VAULT_STANDING_WRITE_DENIED",
			);
		}
		if (row.status === "active") {
			throw new BusinessRuleError("Token vault item is already stored.", 409, "TOKEN_VAULT_WRITE_ONCE");
		}
		assertNameIsNotValue(row.name, value);
		await this.writeSessionMaterial(caller, row.id, row.session_id ?? row.id, value);
		const db = await DB.getInstance();
		await db
			.updateTable("token_vault_reference")
			.set({ status: "active", updated_at: new Date() })
			.where("id", "=", row.id)
			.where("org_id", "=", caller.orgId)
			.execute();
		await AuditLogService.notifyAuditSystem({
			action: "token_vault_collection_stored",
			org_id: caller.orgId,
			user_id: caller.userId,
			message: "Token vault collection stored.",
			details: { reference_id: row.id, kind: row.kind },
		});
		tokenVaultLog(`collection stored reference ${row.id}`, "info", [value]);
		return toPublic({ ...row, status: "active" });
	}

	public static async storeSession(
		caller: TokenVaultCaller,
		input: { name: string; session_id: string; value: string },
	): Promise<TokenVaultPublicItem> {
		await this.assertPrincipal(caller);
		await this.assertEnabled(caller.orgId);
		await this.assertPermission(caller, "configure_token_vault");
		const name = input.name?.trim();
		if (!name || !input.session_id || !input.value) {
			throw new ValidationError("Name, session id, and value are required.", "VALIDATION_ERROR");
		}
		assertNameIsNotValue(name, input.value);

		const id = randomUUID();
		await this.writeSessionMaterial(caller, id, input.session_id, input.value);
		const db = await DB.getInstance();
		const now = new Date();
		await db
			.insertInto("token_vault_reference")
			.values({
				id,
				org_id: caller.orgId,
				kind: "session",
				name,
				app_id: null,
				env_type_id: null,
				env_key: null,
				session_id: input.session_id,
				status: "active",
				created_by: caller.userId,
				created_at: now,
				updated_at: now,
			})
			.execute();
		await AuditLogService.notifyAuditSystem({
			action: "token_vault_collection_stored",
			org_id: caller.orgId,
			user_id: caller.userId,
			message: "Token vault session item stored.",
			details: { reference_id: id, kind: "session" },
		});
		tokenVaultLog(`session item stored reference ${id}`, "info", [input.value]);
		return {
			reference: id,
			name,
			kind: "session",
			status: "active",
			stub: TOKEN_VAULT_STUB,
		};
	}

	private static async writeSessionMaterial(
		caller: TokenVaultCaller,
		referenceId: string,
		sessionId: string,
		value: string,
	) {
		try {
			const kms = await KMSClient.getInstance();
			const sessionToken = await getVaultSessionToken(caller.userId, caller.orgId, "vault:write");
			await kms.vaultWrite(
				{
					orgId: caller.orgId,
					scopeId: TOKEN_VAULT_SCOPE_ID,
					entryType: "secret",
					key: referenceId,
					envTypeId: sessionId,
					value: Buffer.from(value, "utf-8"),
					createdBy: caller.userId,
				},
				sessionToken,
			);
		} catch (error) {
			const raw = error instanceof Error ? error.message : "store failed";
			tokenVaultLog(`session store failed reference ${referenceId}: ${raw}`, "error", [value]);
			throw new BusinessRuleError(
				scrubSecrets("Token vault store failed.", [value]),
				422,
				"TOKEN_VAULT_STORE_FAILED",
			);
		}
	}

	private static async resolveValue(caller: TokenVaultCaller, row: ReferenceRow): Promise<string> {
		if (row.status !== "active") {
			tokenVaultLog(`reference not ready ${row.id}`, "info");
			throw new BusinessRuleError("Token vault reference is not ready.", 422, "TOKEN_VAULT_NOT_READY");
		}
		try {
			const vaultBacked =
				row.kind === "standing" ||
				(row.kind === "llm_request" && Boolean(row.env_key && row.app_id && row.env_type_id));
			if (vaultBacked) {
				const value = await this.readStandingMaterial(caller, {
					appId: row.app_id ?? "",
					envTypeId: row.env_type_id ?? "",
					key: row.env_key ?? row.name,
				});
				if (!value) {
					throw new NotFoundError("Token vault reference", row.id);
				}
				return value;
			}
			const kms = await KMSClient.getInstance();
			const sessionToken = await getVaultSessionToken(caller.userId, caller.orgId, "vault:read");
			const result = await kms.vaultRead(
				{
					orgId: caller.orgId,
					scopeId: TOKEN_VAULT_SCOPE_ID,
					entryType: "secret",
					key: row.id,
					envTypeId: row.session_id ?? row.id,
					clientSideDecrypt: false,
				},
				sessionToken,
			);
			return result.encryptedValue.toString("utf-8");
		} catch (error) {
			if (error instanceof AppError) throw error;
			tokenVaultLog(`resolve failed reference ${row.id}`, "error");
			throw new BusinessRuleError("Token vault reference could not be resolved.", 422, "TOKEN_VAULT_RESOLVE_FAILED");
		}
	}

	public static async listRequests(caller: TokenVaultCaller): Promise<TokenVaultRequestView[]> {
		await this.assertPrincipal(caller);
		await this.assertEnabled(caller.orgId);
		await this.assertPermission(caller, "configure_token_vault");

		const db = await DB.getInstance();
		const rows = (await db
			.selectFrom("token_vault_reference")
			.selectAll()
			.where("org_id", "=", caller.orgId)
			.where("kind", "in", ["llm_request", "session"])
			.orderBy("created_at", "desc")
			.execute()) as ReferenceRow[];

		const appIds = [...new Set(rows.map(row => row.app_id).filter((id): id is string => Boolean(id)))];
		const envTypeIds = [...new Set(rows.map(row => row.env_type_id).filter((id): id is string => Boolean(id)))];
		const apps = appIds.length === 0
			? []
			: await db
				.selectFrom("app")
				.select(["id", "name"])
				.where("org_id", "=", caller.orgId)
				.where("id", "in", appIds)
				.execute();
		const envTypes = envTypeIds.length === 0
			? []
			: await db
				.selectFrom("env_type")
				.select(["id", "name", "is_protected"])
				.where("org_id", "=", caller.orgId)
				.where("id", "in", envTypeIds)
				.execute();
		const appNames = new Map(apps.map(app => [app.id, app.name]));
		const envById = new Map(envTypes.map(envType => [envType.id, envType]));

		return rows.map(row => {
			const envType = row.env_type_id ? envById.get(row.env_type_id) : undefined;
			return {
				reference: row.id,
				name: row.name,
				secret_name: row.name,
				agent_label: "Agent",
				app_id: row.app_id,
				app_name: row.app_id ? appNames.get(row.app_id) ?? "" : "",
				env_type_id: row.env_type_id,
				environment_type: envType?.name ?? "",
				protected: envType ? envType.is_protected === true : null,
				session_id: row.session_id ?? "",
				status: row.status,
				kind: row.kind,
				stub: TOKEN_VAULT_STUB,
			};
		});
	}

	/**
	 * Human authorization. The caller supplies a reference id only.
	 * Existing vault material is copied server-side. The response is metadata.
	 */
	public static async authorizeRequest(caller: TokenVaultCaller, id: string): Promise<TokenVaultPublicItem> {
		await this.assertPrincipal(caller);
		await this.assertEnabled(caller.orgId);
		await this.assertPermission(caller, "configure_token_vault");

		const row = await this.requireOwnReference(caller, id);
		if (row.status === "active") {
			tokenVaultLog(`authorize already active reference ${row.id}`, "info");
			return toPublic(row);
		}

		const material = await this.readExistingMaterial(caller, row);
		if (!material) {
			tokenVaultLog(`authorize not ready reference ${row.id}`, "info");
			throw new BusinessRuleError("Token vault reference is not ready.", 422, "TOKEN_VAULT_NOT_READY");
		}

		if (row.kind !== "standing") {
			await this.writeSessionMaterial(caller, row.id, row.session_id ?? row.id, material);
		}

		const db = await DB.getInstance();
		await db
			.updateTable("token_vault_reference")
			.set({ status: "active", updated_at: new Date() })
			.where("id", "=", row.id)
			.where("org_id", "=", caller.orgId)
			.where("status", "=", "pending_collection")
			.execute();

		await AuditLogService.notifyAuditSystem({
			action: "token_vault_request_authorized",
			org_id: caller.orgId,
			user_id: caller.userId,
			message: "Token vault request authorized.",
			details: { reference_id: row.id, kind: row.kind },
		});
		tokenVaultLog(`authorized reference ${row.id}`, "info");
		return toPublic({ ...row, status: "active" });
	}

	private static async readExistingMaterial(caller: TokenVaultCaller, row: ReferenceRow): Promise<string | null> {
		const appId = row.app_id;
		const envTypeId = row.env_type_id;
		const key = row.env_key || row.name;
		if (!appId || !envTypeId || !key) return null;

		for (const entryType of ["env", "secret"] as const) {
			try {
				const record = await VaultEntryService.get(entryType, {
					key,
					env_type_id: envTypeId,
					app_id: appId,
					org_id: caller.orgId,
					user_id: caller.userId,
				});
				if (record?.value) return record.value;
			} catch (error) {
				if (error instanceof AppError) throw error;
				tokenVaultLog(`authorize lookup failed reference ${row.id}`, "error");
				throw new BusinessRuleError(
					"Token vault reference could not be resolved.",
					422,
					"TOKEN_VAULT_RESOLVE_FAILED",
				);
			}
		}
		return null;
	}

	public static async execReference(
		caller: TokenVaultCaller,
		input: { reference: string; command: string[]; env_name: string; stdin?: boolean },
	) {
		await this.assertPrincipal(caller);
		await this.assertEnabled(caller.orgId);
		if (!tokenVaultExecEnabled()) {
			throw new ForbiddenError("Token vault execution is disabled.", "TOKEN_VAULT_EXEC_DISABLED");
		}
		const row = await this.requireOwnReference(caller, input.reference);
		if (!Array.isArray(input.command) || input.command.length === 0 || input.command.some(part => !part)) {
			throw new ValidationError("A command is required.", "VALIDATION_ERROR");
		}
		if (!isTokenVaultEnvName(input.env_name)) {
			throw new ValidationError("An environment name is required.", "VALIDATION_ERROR");
		}

		const value = await this.resolveValue(caller, row);
		const secrets = [value];
		if (input.command.some(part => part.includes(value))) {
			tokenVaultLog(`execution refused reference ${row.id}`, "info", secrets);
			throw new BusinessRuleError("Token vault execution refused.", 422, "TOKEN_VAULT_EXEC_REFUSED");
		}

		try {
			const child = await runReferenceChild({
				command: input.command,
				envName: input.env_name,
				value,
				useStdin: input.stdin === true,
			});
			const payload = {
				reference: row.id,
				stub: TOKEN_VAULT_STUB,
				exit_code: child.code,
				stdout: scrubSecrets(child.stdout, secrets),
				stderr: scrubSecrets(child.stderr, secrets),
			};
			tokenVaultLog(`exec reference ${row.id} exit=${child.code}`, "info", secrets);
			return payload;
		} catch (error) {
			const raw = error instanceof Error ? error.message : "execution failed";
			tokenVaultLog(`injection failed reference ${row.id}: ${raw}`, "error", secrets);
			throw new BusinessRuleError(
				scrubSecrets("Token vault execution failed.", secrets),
				422,
				"TOKEN_VAULT_EXEC_FAILED",
			);
		}
	}
}
