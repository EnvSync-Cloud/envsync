import { randomUUID } from "node:crypto";

import { ForbiddenError, NotFoundError, ValidationError } from "@/libs/errors";
import { DB } from "@/libs/db";
import { KMSClient } from "@/libs/kms/client";
import { getVaultSessionToken } from "@/libs/kms/session-manager";
import { TOKEN_VAULT_SCOPE_ID } from "@/services/token-vault.contract";
import { TokenVaultService, type TokenVaultCaller } from "@/services/token-vault.service";
import type { TokenVaultIntegration, TokenVaultIntegrationKind } from "@/types/db";
import type { Selectable } from "kysely";
import { config } from "@/utils/env";

const ENTRY_TYPE = "integration";
const STEP_UP_URL_SCOPE = "step_up";

type IntegrationRow = Selectable<TokenVaultIntegration>;

type StoredSecret = {
	secret?: string;
	access_token?: string;
	refresh_token?: string;
};

export type OAuthFetch = (url: string, init: RequestInit) => Promise<Response>;

let oauthFetch: OAuthFetch = (url, init) => fetch(url, init);

export function setAccessOAuthFetchForTests(next: OAuthFetch | null) {
	oauthFetch = next ?? ((url, init) => fetch(url, init));
}

function clean(value: unknown, max = 200) {
	if (typeof value !== "string") return null;
	const text = value.trim();
	if (!text || text.length > max || /[\u0000-\u001f]/.test(text)) return null;
	return text;
}

function hostOf(value: string) {
	return value.trim().toLowerCase().replace(/:\d+$/, "");
}

function hint(secret: string) {
	return secret.length >= 4 ? secret.slice(-4) : null;
}

function isUniqueViolation(error: unknown) {
	return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "23505");
}

function vaultKeyFor(integrationId: string, userId?: string) {
	return userId ? `access:${integrationId}:${userId}` : `access:${integrationId}`;
}

export function stepUpAuthorizeUrl() {
	const issuer = (config.ATRIUM_PUBLIC_URL || config.ATRIUM_ISSUER || "").replace(/\/$/, "");
	return `${issuer}/oauth/authorize?prompt=login&max_age=0&scope=${STEP_UP_URL_SCOPE}`;
}

function assertElevated(caller: TokenVaultCaller, required: boolean) {
	if (!required) return;
	if (caller.elevatedUntil && caller.elevatedUntil.getTime() > Date.now()) return;
	throw new ForbiddenError("Step-up authentication is required.", "STEP_UP_REQUIRED");
}

async function writeSecret(caller: TokenVaultCaller, key: string, payload: StoredSecret) {
	const kms = await KMSClient.getInstance();
	const session = await getVaultSessionToken(caller.userId, caller.orgId, "vault:write");
	await kms.vaultWrite(
		{
			orgId: caller.orgId,
			scopeId: TOKEN_VAULT_SCOPE_ID,
			entryType: ENTRY_TYPE,
			key,
			envTypeId: "access",
			value: Buffer.from(JSON.stringify(payload), "utf8"),
			createdBy: caller.userId,
		},
		session,
	);
}

async function readSecret(caller: TokenVaultCaller, key: string): Promise<StoredSecret | null> {
	const kms = await KMSClient.getInstance();
	const session = await getVaultSessionToken(caller.userId, caller.orgId, "vault:read");
	try {
		const result = await kms.vaultRead(
			{
				orgId: caller.orgId,
				scopeId: TOKEN_VAULT_SCOPE_ID,
				entryType: ENTRY_TYPE,
				key,
				envTypeId: "access",
				clientSideDecrypt: false,
			},
			session,
		);
		return JSON.parse(result.encryptedValue.toString("utf8")) as StoredSecret;
	} catch {
		return null;
	}
}

function publicIntegration(row: IntegrationRow, userStatus?: string) {
	return {
		id: row.id,
		name: row.name,
		kind: row.kind,
		host: row.host,
		header_name: row.header_name,
		header_prefix: row.header_prefix,
		query_param: row.query_param,
		env_name: row.env_name,
		path_prefix: row.path_prefix,
		status: userStatus ?? row.status,
		credential_hint: row.credential_hint,
	};
}

export class AccessTreeService {
	public static async create(caller: TokenVaultCaller, body: Record<string, unknown>) {
		await TokenVaultService.assertPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		if (!await TokenVaultService.userHasPermission(caller.userId, caller.orgId, "configure_token_vault")) {
			throw new ForbiddenError("You do not have permission to perform this action.", "TOKEN_VAULT_FORBIDDEN");
		}
		const name = clean(body.name, 80);
		if (!name) throw new ValidationError("A tree name is required.", "ACCESS_TREE_INVALID");
		const db = await DB.getInstance();
		const id = randomUUID();
		const now = new Date();
		try {
			await db.insertInto("token_vault_access").values({
				id,
				org_id: caller.orgId,
				name,
				step_up_required: body.step_up_required === true,
				created_by: caller.userId,
				created_at: now,
				updated_at: now,
			}).execute();
		} catch (error) {
			if (isUniqueViolation(error)) {
				throw new ValidationError("An access tree with that name already exists.", "ACCESS_TREE_EXISTS");
			}
			throw error;
		}
		return { id, name, step_up_required: body.step_up_required === true, integrations: [] };
	}

	public static async list(caller: TokenVaultCaller, q?: string) {
		await TokenVaultService.assertPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		const db = await DB.getInstance();
		const needle = q?.trim().toLowerCase() ?? "";
		const trees = await db
			.selectFrom("token_vault_access")
			.selectAll()
			.where("org_id", "=", caller.orgId)
			.orderBy("name")
			.execute();
		const integrations = await this.visibleIntegrations(caller);
		return trees
			.map(tree => ({
				id: tree.id,
				name: tree.name,
				step_up_required: tree.step_up_required,
				integrations: integrations.filter(row => row.access_id === tree.id).map(row => row.view),
			}))
			.filter(tree => {
				if (!needle) return true;
				if (tree.name.toLowerCase().includes(needle)) return true;
				return tree.integrations.some(item =>
					item.name.toLowerCase().includes(needle) || item.host.toLowerCase().includes(needle),
				);
			});
	}

	public static async get(caller: TokenVaultCaller, treeName: string) {
		await TokenVaultService.assertPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		const tree = await this.requireTree(caller.orgId, treeName);
		const integrations = await this.visibleIntegrations(caller, tree.id);
		return {
			id: tree.id,
			name: tree.name,
			step_up_required: tree.step_up_required,
			integrations: integrations.map(row => row.view),
		};
	}

	public static async addIntegration(caller: TokenVaultCaller, treeName: string, body: Record<string, unknown>) {
		await TokenVaultService.assertPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		if (!await TokenVaultService.userHasPermission(caller.userId, caller.orgId, "configure_token_vault")) {
			throw new ForbiddenError("You do not have permission to perform this action.", "TOKEN_VAULT_FORBIDDEN");
		}
		const tree = await this.requireTree(caller.orgId, treeName);
		const name = clean(body.name, 80);
		const host = clean(body.host, 253);
		const kind = body.kind === "api_key" || body.kind === "header" || body.kind === "oauth" ? body.kind : null;
		if (!name || !host || !kind) {
			throw new ValidationError("Name, host, and kind are required.", "ACCESS_INTEGRATION_INVALID");
		}
		const secret = typeof body.secret === "string" ? body.secret : "";
		if (kind !== "oauth" && secret.length < 1) {
			throw new ValidationError("A secret is required.", "ACCESS_INTEGRATION_INVALID");
		}
		const id = randomUUID();
		const key = vaultKeyFor(id);
		if (kind !== "oauth") {
			await writeSecret(caller, key, { secret });
		}
		const now = new Date();
		const db = await DB.getInstance();
		await db.insertInto("token_vault_integration").values({
			id,
			access_id: tree.id,
			org_id: caller.orgId,
			name,
			kind: kind as TokenVaultIntegrationKind,
			host: hostOf(host),
			header_name: clean(body.header_name, 80),
			header_prefix: typeof body.header_prefix === "string" ? body.header_prefix.slice(0, 40) : null,
			query_param: clean(body.query_param, 80),
			env_name: clean(body.env_name, 80),
			path_prefix: clean(body.path_prefix, 200),
			oauth_authorize_url: clean(body.oauth_authorize_url, 500),
			oauth_token_url: clean(body.oauth_token_url, 500),
			oauth_scopes: typeof body.oauth_scopes === "string" ? body.oauth_scopes.slice(0, 500) : "",
			oauth_client_id: clean(body.oauth_client_id, 200),
			vault_key: kind === "oauth" ? null : key,
			credential_hint: kind === "oauth" ? null : hint(secret),
			status: kind === "oauth" ? "pending_auth" : "active",
			created_at: now,
			updated_at: now,
		}).execute();
		const row = await db.selectFrom("token_vault_integration").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
		return publicIntegration(row);
	}

	public static async inject(
		caller: TokenVaultCaller,
		treeName: string,
		input: { host: string; path?: string; query?: Record<string, string> },
	) {
		await TokenVaultService.assertPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		const tree = await this.requireTree(caller.orgId, treeName);
		assertElevated(caller, tree.step_up_required);
		const host = hostOf(input.host);
		const path = input.path ?? "/";
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("token_vault_integration")
			.selectAll()
			.where("access_id", "=", tree.id)
			.execute();
		const onHost = rows.filter(row => row.host === host);
		if (onHost.length === 0) return { matched: false, mitm: false, headers: {}, query: {} };
		const match = onHost.find(row => !row.path_prefix || path.startsWith(row.path_prefix));
		if (!match) return { matched: false, mitm: true, headers: {}, query: {} };
		if (match.kind === "oauth") {
			const grant = await db
				.selectFrom("token_vault_user_credential")
				.selectAll()
				.where("integration_id", "=", match.id)
				.where("user_id", "=", caller.userId)
				.executeTakeFirst();
			if (!grant || grant.status !== "active") {
				return {
					matched: true,
					mitm: true,
					pending_auth: true,
					integration_id: match.id,
					authorize_url: match.oauth_authorize_url,
					headers: {},
					query: {},
				};
			}
			const stored = await readSecret(caller, grant.vault_key);
			return this.materialResponse(match, stored?.access_token ?? "", input.query ?? {});
		}
		const stored = match.vault_key ? await readSecret(caller, match.vault_key) : null;
		return this.materialResponse(match, stored?.secret ?? "", input.query ?? {});
	}

	public static async env(caller: TokenVaultCaller, treeName: string) {
		await TokenVaultService.assertPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		const tree = await this.requireTree(caller.orgId, treeName);
		assertElevated(caller, tree.step_up_required);
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("token_vault_integration")
			.selectAll()
			.where("access_id", "=", tree.id)
			.execute();
		const values: Record<string, string> = {};
		for (const row of rows) {
			if (!row.env_name) continue;
			let secret = "";
			if (row.kind === "oauth") {
				const grant = await db
					.selectFrom("token_vault_user_credential")
					.selectAll()
					.where("integration_id", "=", row.id)
					.where("user_id", "=", caller.userId)
					.where("status", "=", "active")
					.executeTakeFirst();
				if (!grant) continue;
				secret = (await readSecret(caller, grant.vault_key))?.access_token ?? "";
			} else if (row.vault_key) {
				secret = (await readSecret(caller, row.vault_key))?.secret ?? "";
			}
			if (secret) values[row.env_name] = secret;
		}
		return { env: values };
	}

	public static async oauthStart(caller: TokenVaultCaller, treeName: string, integrationId: string) {
		await TokenVaultService.assertPrincipal(caller);
		const tree = await this.requireTree(caller.orgId, treeName);
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("token_vault_integration")
			.selectAll()
			.where("id", "=", integrationId)
			.where("access_id", "=", tree.id)
			.executeTakeFirst();
		if (!row || row.kind !== "oauth" || !row.oauth_authorize_url) {
			throw new NotFoundError("OAuth integration", integrationId);
		}
		const state = randomUUID();
		const url = new URL(row.oauth_authorize_url);
		if (row.oauth_client_id) url.searchParams.set("client_id", row.oauth_client_id);
		url.searchParams.set("state", state);
		if (row.oauth_scopes) url.searchParams.set("scope", row.oauth_scopes);
		return { integration_id: row.id, status: "pending_auth" as const, authorize_url: url.toString(), state };
	}

	public static async oauthCallback(
		caller: TokenVaultCaller,
		treeName: string,
		integrationId: string,
		body: { code?: string; redirect_uri?: string },
	) {
		await TokenVaultService.assertPrincipal(caller);
		const tree = await this.requireTree(caller.orgId, treeName);
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("token_vault_integration")
			.selectAll()
			.where("id", "=", integrationId)
			.where("access_id", "=", tree.id)
			.executeTakeFirst();
		if (!row || !row.oauth_token_url) throw new NotFoundError("OAuth integration", integrationId);
		const response = await oauthFetch(row.oauth_token_url, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				code: body.code ?? "",
				redirect_uri: body.redirect_uri ?? "",
				grant_type: "authorization_code",
				client_id: row.oauth_client_id ?? "",
			}),
		});
		if (!response.ok) {
			throw new ValidationError("The provider did not return a token.", "ACCESS_OAUTH_FAILED");
		}
		const token = await response.json() as { access_token?: string; refresh_token?: string };
		if (!token.access_token) {
			throw new ValidationError("The provider did not return a token.", "ACCESS_OAUTH_FAILED");
		}
		const key = vaultKeyFor(row.id, caller.userId);
		await writeSecret(caller, key, { access_token: token.access_token, refresh_token: token.refresh_token });
		const now = new Date();
		await db
			.insertInto("token_vault_user_credential")
			.values({
				id: randomUUID(),
				integration_id: row.id,
				user_id: caller.userId,
				vault_key: key,
				status: "active",
				created_at: now,
				updated_at: now,
			})
			.onConflict(conflict => conflict.columns(["integration_id", "user_id"]).doUpdateSet({
				vault_key: key,
				status: "active",
				updated_at: now,
			}))
			.execute();
		return { integration_id: row.id, status: "active" as const };
	}

	private static async visibleIntegrations(caller: TokenVaultCaller, accessId?: string) {
		const db = await DB.getInstance();
		let query = db.selectFrom("token_vault_integration").selectAll().where("org_id", "=", caller.orgId);
		if (accessId) query = query.where("access_id", "=", accessId);
		const rows = await query.execute();
		if (rows.length === 0) return [];
		const grants = await db
			.selectFrom("token_vault_user_credential")
			.select(["integration_id", "status"])
			.where("user_id", "=", caller.userId)
			.where("integration_id", "in", rows.map(row => row.id))
			.execute();
		const statusByIntegration = new Map(grants.map(grant => [grant.integration_id, grant.status]));
		return rows.map(row => ({
			access_id: row.access_id,
			view: publicIntegration(
				row,
				row.kind === "oauth" ? statusByIntegration.get(row.id) ?? "pending_auth" : undefined,
			),
		}));
	}

	private static materialResponse(row: IntegrationRow, secret: string, query: Record<string, string>) {
		const headers: Record<string, string> = {};
		const nextQuery = { ...query };
		if (row.header_name && secret) {
			const prefix = row.header_prefix ?? "";
			headers[row.header_name] = `${prefix}${secret}`;
		}
		if (row.query_param && secret) nextQuery[row.query_param] = secret;
		return { matched: true, mitm: true, pending_auth: false, integration: row.name, headers, query: nextQuery };
	}

	private static async requireTree(orgId: string, name: string) {
		const db = await DB.getInstance();
		const tree = await db
			.selectFrom("token_vault_access")
			.selectAll()
			.where("org_id", "=", orgId)
			.where("name", "=", name)
			.executeTakeFirst();
		if (!tree) throw new NotFoundError("Access tree", name);
		return tree;
	}
}
