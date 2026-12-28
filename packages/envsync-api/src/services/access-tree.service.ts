import { randomBytes, randomUUID } from "node:crypto";

import { sql, type Selectable } from "kysely";

import {
	accessTokenNeedsRefresh,
	assertOAuthRedirectUri,
	expiresAtFromExpiresIn,
	parseOAuthConfig,
	parseOAuthTokenResponse,
	type ConnectorOAuthConfig,
} from "@/helpers/oauth-grant";
import { parseConnectorLogoUrl } from "@/helpers/connector-logo";
import { assertSafeMcpUrl, assertSafeProviderUrl, safeProviderFetch, type ProviderFetchInit } from "@/helpers/provider-url";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/libs/errors";
import { DB } from "@/libs/db";
import { KMSClient } from "@/libs/kms/client";
import { getVaultSessionToken } from "@/libs/kms/session-manager";
import { BrokerAgentError, BrokerAgentService, isCliDpopCaller, type BrokerGrant } from "@/services/broker-agent.service";
import {
	asHeaderMap,
	asSecretHeaders,
	getConnectorCatalog,
	getConnectorPreset,
	resolveConnectorAttach,
} from "@/services/connector-catalog";
import { canonicalizePath, integrationCoversPath } from "@/services/machine-identity.service";
import { TOKEN_VAULT_SCOPE_ID } from "@/services/token-vault.contract";
import { TokenVaultService, type TokenVaultCaller } from "@/services/token-vault.service";
import type { AccessTreeOAuthState, TokenVaultIntegration } from "@/types/db";
import { config } from "@/utils/env";

/**
 * A CLI client token that carries no device key (no cnf.jkt) is not a broker
 * caller, but it must not fall through to the browser manager path either.
 */
function assertCliDeviceBound(caller: TokenVaultCaller, machine: boolean) {
	if (!machine && caller.clientId === config.ATRIUM_CLI_CLIENT_ID && !caller.deviceJkt) {
		throw new BrokerAgentError("This call is not a CLI broker session.", 403, "BROKER_CLIENT_REQUIRED");
	}
}

/** miniKMS VaultService accepts only env, secret, or gpg (vault.proto). */
const ENTRY_TYPE = "secret";
/**
 * Pre-fix writes used this type. Real miniKMS rejected it, so production rows
 * were never stored; the mock KMS did not enforce the enum. Read falls back
 * so a mock-backed or otherwise permissive vault still decrypts those keys.
 */
const LEGACY_ENTRY_TYPE = "integration";
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const GRPC_NOT_FOUND = 5;

export { stepUpAuthorizeUrl } from "@/services/step-up-auth";

type IntegrationRow = Selectable<TokenVaultIntegration>;
type OAuthStateRow = Selectable<AccessTreeOAuthState>;

/** Step-up with the pending OAuth transaction so the caller can resume it after re-login. */
export class StepUpRequiredError extends ForbiddenError {
	readonly state: string;
	readonly integrationId: string;

	constructor(state: string, integrationId: string) {
		super("Step-up authentication is required.", "STEP_UP_REQUIRED");
		this.state = state;
		this.integrationId = integrationId;
	}
}

type StoredSecret = {
	secret?: string;
	access_token?: string;
	refresh_token?: string;
	expires_at?: number;
	oauth_client_id?: string;
	oauth_client_secret?: string;
};

function isOAuthIntegration(row: Pick<IntegrationRow, "oauth_authorize_url" | "oauth_token_url">) {
	return Boolean(row.oauth_authorize_url && row.oauth_token_url);
}

function dashboardOrigin(): string | undefined {
	try {
		return new URL(config.DASHBOARD_URL).origin;
	} catch {
		return undefined;
	}
}

async function readJsonBody(response: Response): Promise<unknown> {
	try {
		return await response.json();
	} catch {
		return null;
	}
}

export type OAuthFetch = (url: string, init: ProviderFetchInit) => Promise<Response>;

let oauthFetch: OAuthFetch = (url, init) => fetch(url, init);
const refreshInflight = new Map<string, Promise<string | null>>();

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

function machineIntegrationRank(prefix: string | null): number {
	if (!prefix) return 0;
	const canonical = canonicalizePath(prefix);
	return canonical ? canonical.length : 0;
}

function isUniqueViolation(error: unknown) {
	return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "23505");
}

function vaultKeyFor(integrationId: string, userId?: string) {
	return userId ? `access:${integrationId}:${userId}` : `access:${integrationId}`;
}

function dcrClientSecretKey(integrationId: string, stateId: string) {
	return `access:${integrationId}:dcr:${stateId}`;
}

function assertElevated(caller: TokenVaultCaller, required: boolean) {
	if (!required) return;
	if (isElevated(caller)) return;
	throw new ForbiddenError("Step-up authentication is required.", "STEP_UP_REQUIRED");
}

function isElevated(caller: TokenVaultCaller) {
	return Boolean(caller.elevatedUntil && caller.elevatedUntil.getTime() > Date.now());
}

/**
 * Inject and env read hand out integration secrets, so they need a
 * manager-level role. `configure_token_vault` is the manager-level grant
 * (org admins and the Manager role); viewers and developers do not have it.
 * CLI broker calls check it again on every read: the session open checked it
 * once, and that 15-minute row would otherwise keep serving secrets after the
 * grant is removed.
 */
async function assertManagerRole(caller: TokenVaultCaller) {
	const allowed = await TokenVaultService.userHasPermission(
		caller.userId,
		caller.orgId,
		"configure_token_vault",
	);
	if (!allowed) {
		throw new ForbiddenError(
			"Reading integration secrets requires a manager-level role.",
			"ACCESS_MANAGER_ROLE_REQUIRED",
		);
	}
}

/**
 * PKCE code_challenge = BASE64URL(SHA256(code_verifier)) exactly as RFC 7636
 * requires: a slow KDF here would break the exchange. The digest is the same
 * WebCrypto SHA-256 the DPoP `ath` claim uses.
 */
async function pkceChallenge(verifier: string) {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	return Buffer.from(digest).toString("base64url");
}

/**
 * Every access-tree route runs the principal check and, for device-bound
 * sessions, the device approval check. A device key without its client id is
 * not a verifiable binding and is refused; a CLI session must show an approved,
 * unrevoked device row (client id and device key thumbprint both present).
 */
async function assertAccessPrincipal(caller: TokenVaultCaller) {
	await assertDeviceApproved(caller);
	await TokenVaultService.assertPrincipal(caller);
}

async function assertDeviceApproved(caller: TokenVaultCaller) {
	const cliClient = config.ATRIUM_CLI_CLIENT_ID;
	const deviceBound = Boolean(caller.deviceJkt) || caller.clientId === cliClient;
	if (!deviceBound) return;
	if (!caller.clientId || !caller.directoryUserId || !caller.deviceJkt) {
		throw new ForbiddenError("This call requires an approved device.", "ACCESS_DEVICE_REQUIRED");
	}
	if (caller.clientId !== cliClient) return;
	const db = await DB.getInstance();
	const row = await db
		.selectFrom("session_devices")
		.select(["approval_status"])
		.where("directory_user_id", "=", caller.directoryUserId)
		.where("jkt", "=", caller.deviceJkt)
		.where("client_id", "=", cliClient)
		.where("revoked_at", "is", null)
		.executeTakeFirst();
	// Only a live `active` row is an approved device. The old `approved` value
	// is dead: migration 037 allows `active` and `pending`, nothing else.
	if (!row || row.approval_status !== "active") {
		throw new ForbiddenError("This call requires an approved device.", "ACCESS_DEVICE_REQUIRED");
	}
}

function isMissingVaultEntry(error: unknown) {
	if (!(error instanceof Error)) return false;
	const code = "code" in error ? (error as { code?: unknown }).code : undefined;
	if (code === GRPC_NOT_FOUND) return true;
	const message = error.message.toLowerCase();
	return message.includes("vault entry not found") || message === "not_found";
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

async function readVaultPayload(
	caller: TokenVaultCaller,
	key: string,
	entryType: string,
	session: string,
): Promise<StoredSecret> {
	const kms = await KMSClient.getInstance();
	const result = await kms.vaultRead(
		{
			orgId: caller.orgId,
			scopeId: TOKEN_VAULT_SCOPE_ID,
			entryType,
			key,
			envTypeId: "access",
			clientSideDecrypt: false,
		},
		session,
	);
	return JSON.parse(result.encryptedValue.toString("utf8")) as StoredSecret;
}

async function readStoredSecret(caller: TokenVaultCaller, key: string): Promise<StoredSecret> {
	const session = await getVaultSessionToken(caller.userId, caller.orgId, "vault:read");
	try {
		return await readVaultPayload(caller, key, ENTRY_TYPE, session);
	} catch (error) {
		if (!isMissingVaultEntry(error)) throw error;
		try {
			return await readVaultPayload(caller, key, LEGACY_ENTRY_TYPE, session);
		} catch {
			throw error;
		}
	}
}

async function readSecret(caller: TokenVaultCaller, key: string): Promise<StoredSecret | null> {
	try {
		return await readStoredSecret(caller, key);
	} catch {
		return null;
	}
}

/** The OAuth client secret. A vault error or an empty value fails closed. */
async function requireClientSecret(caller: TokenVaultCaller, key: string | null): Promise<string> {
	if (!key) throw new ValidationError("The provider did not return a token.", "ACCESS_OAUTH_FAILED");
	let stored: StoredSecret;
	try {
		stored = await readStoredSecret(caller, key);
	} catch {
		throw new ValidationError("The provider did not return a token.", "ACCESS_OAUTH_FAILED");
	}
	const secret = stored.secret ?? "";
	if (!secret) throw new ValidationError("The provider did not return a token.", "ACCESS_OAUTH_FAILED");
	return secret;
}

/**
 * Confidential DCR secrets live on the pending state, then on the user grant.
 * Shared Slack-style app secrets stay on the integration vault key.
 */
async function resolveOAuthClientSecret(
	caller: TokenVaultCaller,
	row: IntegrationRow,
	oauthConfig: ConnectorOAuthConfig,
	stored?: StoredSecret | null,
	pending?: { id: string; oauth_client_id: string | null } | null,
): Promise<string> {
	if (oauthConfig.token_auth === "none") return "";
	if (stored?.oauth_client_secret) return stored.oauth_client_secret;
	if (pending?.oauth_client_id) {
		const dcr = await readSecret(caller, dcrClientSecretKey(row.id, pending.id));
		if (dcr?.secret) return dcr.secret;
	}
	return requireClientSecret(caller, row.vault_key);
}

/** A consume update that matched nothing. Map the row back to the same 403 the pre-check uses. */
async function oauthStateConsumeError(
	stateId: string,
	userId: string,
	accessId: string,
	integrationId: string,
): Promise<ForbiddenError> {
	const db = await DB.getInstance();
	const again = await db
		.selectFrom("access_tree_oauth_state")
		.selectAll()
		.where("id", "=", stateId)
		.executeTakeFirst();
	if (!again) return new ForbiddenError("The OAuth state is not valid.", "ACCESS_OAUTH_STATE_INVALID");
	if (again.user_id !== userId || again.access_id !== accessId || again.integration_id !== integrationId) {
		return new ForbiddenError("The OAuth state is not valid for this request.", "ACCESS_OAUTH_STATE_FORBIDDEN");
	}
	if (again.expires_at.getTime() <= Date.now()) {
		return new ForbiddenError("The OAuth state has expired.", "ACCESS_OAUTH_STATE_EXPIRED");
	}
	return new ForbiddenError("The OAuth state was already used.", "ACCESS_OAUTH_STATE_CONSUMED");
}

/**
 * The response shape for an integration. `credential_hint` is manager-only:
 * list and get drop the field entirely for anyone without
 * `configure_token_vault`, so a hint never leaks to a viewer or developer.
 */
function jsonbValue<T>(value: T | null | undefined, fallback: T): T {
	return value == null ? fallback : value;
}

function resolveLogoUrl(row: IntegrationRow): string | null {
	if (row.logo_url) return row.logo_url;
	if (!row.catalog_id) return null;
	return getConnectorPreset(row.catalog_id)?.logo_url ?? null;
}

function publicIntegration(row: IntegrationRow, userStatus?: string, includeHint = true) {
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
		mcp_url: row.mcp_url,
		mcp_transport: row.mcp_transport,
		static_headers: jsonbValue(row.static_headers, {}),
		secret_headers: jsonbValue(row.secret_headers, []),
		catalog_id: row.catalog_id,
		catalog_version: row.catalog_version,
		logo_url: resolveLogoUrl(row),
		status: userStatus ?? row.status,
		...(includeHint ? { credential_hint: row.credential_hint } : {}),
	};
}

function publicTree(
	tree: { id: string; name: string; step_up_required: boolean; app_id: string | null; env_type_id: string | null },
	integrations: ReturnType<typeof publicIntegration>[],
) {
	return {
		id: tree.id,
		name: tree.name,
		step_up_required: tree.step_up_required,
		app_id: tree.app_id,
		env_type_id: tree.env_type_id,
		integrations,
	};
}

export class AccessTreeService {
	public static async create(caller: TokenVaultCaller, body: Record<string, unknown>) {
		await assertAccessPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		if (!await TokenVaultService.userHasPermission(caller.userId, caller.orgId, "configure_token_vault")) {
			throw new ForbiddenError("You do not have permission to perform this action.", "TOKEN_VAULT_FORBIDDEN");
		}
		const name = clean(body.name, 80);
		if (!name) throw new ValidationError("A tree name is required.", "ACCESS_TREE_INVALID");
		if (name === "." || name === "..") {
			throw new ValidationError("Access group name is reserved.", "ACCESS_TREE_INVALID");
		}
		const db = await DB.getInstance();
		const { appId, envTypeId } = await this.assertTreeScope(caller.orgId, {
			appId: clean(body.app_id, 80),
			envTypeId: clean(body.env_type_id, 80),
		});
		const id = randomUUID();
		const now = new Date();
		try {
			await db.insertInto("token_vault_access").values({
				id,
				org_id: caller.orgId,
				name,
				step_up_required: body.step_up_required === true,
				app_id: appId,
				env_type_id: envTypeId,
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
		return publicTree(
			{ id, name, step_up_required: body.step_up_required === true, app_id: appId, env_type_id: envTypeId },
			[],
		);
	}

	public static async list(caller: TokenVaultCaller, q?: string) {
		await assertAccessPrincipal(caller);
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
			.map(tree => publicTree(
				tree,
				integrations.filter(row => row.access_id === tree.id).map(row => row.view),
			))
			.filter(tree => {
				if (!needle) return true;
				if (tree.name.toLowerCase().includes(needle)) return true;
				return tree.integrations.some(item =>
					item.name.toLowerCase().includes(needle) || item.host.toLowerCase().includes(needle),
				);
			});
	}

	public static async get(caller: TokenVaultCaller, treeName: string) {
		await assertAccessPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		const tree = await this.requireTree(caller.orgId, treeName);
		const integrations = await this.visibleIntegrations(caller, tree.id);
		return publicTree(tree, integrations.map(row => row.view));
	}

	public static async update(caller: TokenVaultCaller, treeName: string, body: Record<string, unknown>) {
		await assertAccessPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		if (!await TokenVaultService.userHasPermission(caller.userId, caller.orgId, "configure_token_vault")) {
			throw new ForbiddenError("You do not have permission to perform this action.", "TOKEN_VAULT_FORBIDDEN");
		}
		if ("name" in body && clean(body.name, 80) !== treeName) {
			throw new ValidationError("Access group name cannot be changed.", "ACCESS_TREE_NAME_IMMUTABLE");
		}
		const tree = await this.requireTree(caller.orgId, treeName);
		const now = new Date();
		const patch: {
			app_id?: string | null;
			env_type_id?: string | null;
			step_up_required?: boolean;
			updated_at: Date;
		} = { updated_at: now };
		if ("app_id" in body || "env_type_id" in body) {
			const nextApp = "app_id" in body ? clean(body.app_id, 80) : tree.app_id;
			const nextEnv = "env_type_id" in body ? clean(body.env_type_id, 80) : tree.env_type_id;
			const { appId, envTypeId } = await this.assertTreeScope(caller.orgId, {
				appId: nextApp,
				envTypeId: nextEnv,
			});
			if ("app_id" in body) patch.app_id = appId;
			if ("env_type_id" in body) patch.env_type_id = envTypeId;
		}
		if ("step_up_required" in body) {
			if (typeof body.step_up_required !== "boolean") {
				throw new ValidationError("step_up_required must be a boolean.", "ACCESS_TREE_INVALID");
			}
			patch.step_up_required = body.step_up_required;
		}
		const db = await DB.getInstance();
		await db.updateTable("token_vault_access").set(patch).where("id", "=", tree.id).execute();
		const saved = await this.requireTree(caller.orgId, treeName);
		const integrations = await this.visibleIntegrations(caller, saved.id);
		return publicTree(saved, integrations.map(row => row.view));
	}

	public static async remove(caller: TokenVaultCaller, treeName: string, expectedId?: string | null) {
		await assertAccessPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		if (!await TokenVaultService.userHasPermission(caller.userId, caller.orgId, "configure_token_vault")) {
			throw new ForbiddenError("You do not have permission to perform this action.", "TOKEN_VAULT_FORBIDDEN");
		}
		const db = await DB.getInstance();
		const confirmedId = typeof expectedId === "string" ? expectedId.trim() : "";
		if (!confirmedId) {
			const tree = await this.requireTree(caller.orgId, treeName);
			await db.deleteFrom("token_vault_access").where("id", "=", tree.id).execute();
			return { removed: true };
		}
		const result = await db
			.deleteFrom("token_vault_access")
			.where("org_id", "=", caller.orgId)
			.where("name", "=", treeName)
			.where("id", "=", confirmedId)
			.executeTakeFirst();
		if (Number(result?.numDeletedRows ?? 0) > 0) {
			return { removed: true };
		}
		const current = await db
			.selectFrom("token_vault_access")
			.select("id")
			.where("org_id", "=", caller.orgId)
			.where("name", "=", treeName)
			.executeTakeFirst();
		if (current) {
			throw new ConflictError(
				"This Access Group was replaced. Refresh the list and try again.",
				"ACCESS_TREE_CHANGED",
			);
		}
		throw new NotFoundError("Access tree", treeName);
	}

	public static async updateIntegration(
		caller: TokenVaultCaller,
		treeName: string,
		integrationId: string,
		body: Record<string, unknown>,
	) {
		await assertAccessPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		if (!await TokenVaultService.userHasPermission(caller.userId, caller.orgId, "configure_token_vault")) {
			throw new ForbiddenError("You do not have permission to perform this action.", "TOKEN_VAULT_FORBIDDEN");
		}
		const tree = await this.requireTree(caller.orgId, treeName);
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("token_vault_integration")
			.selectAll()
			.where("id", "=", integrationId)
			.where("access_id", "=", tree.id)
			.where("org_id", "=", caller.orgId)
			.executeTakeFirst();
		if (!row) throw new NotFoundError("Access integration", integrationId);
		const grant = isOAuthIntegration(row)
			? await db
				.selectFrom("token_vault_user_credential")
				.select(["status"])
				.where("integration_id", "=", row.id)
				.where("user_id", "=", caller.userId)
				.executeTakeFirst()
			: null;
		const userStatus = isOAuthIntegration(row) ? grant?.status ?? "pending_auth" : undefined;
		if (!Object.prototype.hasOwnProperty.call(body, "logo_url")) {
			return publicIntegration(row, userStatus);
		}
		const logoUrl = parseConnectorLogoUrl(body.logo_url);
		const now = new Date();
		await db
			.updateTable("token_vault_integration")
			.set({ logo_url: logoUrl, updated_at: now })
			.where("id", "=", row.id)
			.execute();
		const updated = await db.selectFrom("token_vault_integration").selectAll().where("id", "=", row.id).executeTakeFirstOrThrow();
		return publicIntegration(updated, userStatus);
	}

	public static async removeIntegration(caller: TokenVaultCaller, treeName: string, integrationId: string) {
		await assertAccessPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		if (!await TokenVaultService.userHasPermission(caller.userId, caller.orgId, "configure_token_vault")) {
			throw new ForbiddenError("You do not have permission to perform this action.", "TOKEN_VAULT_FORBIDDEN");
		}
		const tree = await this.requireTree(caller.orgId, treeName);
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("token_vault_integration")
			.select("id")
			.where("id", "=", integrationId)
			.where("access_id", "=", tree.id)
			.where("org_id", "=", caller.orgId)
			.executeTakeFirst();
		if (!row) throw new NotFoundError("Access integration", integrationId);
		await db.deleteFrom("token_vault_integration").where("id", "=", row.id).execute();
		return { removed: true };
	}

	public static async liveBrokers(caller: TokenVaultCaller, accessName?: string) {
		await assertAccessPrincipal(caller);
		const db = await DB.getInstance();
		let query = db
			.selectFrom("machine_identity")
			.select(["id", "name", "access_name", "device_key_hint", "token_expires_at", "status", "credential"])
			.where("org_id", "=", caller.orgId)
			.where("credential", "=", "dpop")
			.where("status", "=", "active")
			.where("token_expires_at", ">", new Date());
		if (accessName) query = query.where("access_name", "=", accessName);
		return query.orderBy("token_expires_at", "desc").execute();
	}

	public static catalog() {
		return getConnectorCatalog();
	}

	public static async addIntegration(caller: TokenVaultCaller, treeName: string, body: Record<string, unknown>) {
		await assertAccessPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		if (!await TokenVaultService.userHasPermission(caller.userId, caller.orgId, "configure_token_vault")) {
			throw new ForbiddenError("You do not have permission to perform this action.", "TOKEN_VAULT_FORBIDDEN");
		}
		const tree = await this.requireTree(caller.orgId, treeName);
		const resolved = await resolveConnectorAttach(body);
		if (resolved.oauth_authorize_url) await assertSafeProviderUrl(resolved.oauth_authorize_url, "oauth_authorize_url");
		if (resolved.oauth_token_url) await assertSafeProviderUrl(resolved.oauth_token_url, "oauth_token_url");
		const id = randomUUID();
		const oauthAttach = Boolean(resolved.oauth_authorize_url && resolved.oauth_token_url);
		const payload: StoredSecret | null = oauthAttach
			? (resolved.clientSecret ? { secret: resolved.clientSecret } : null)
			: (resolved.authNone ? null : { secret: resolved.secret });
		const key = payload ? vaultKeyFor(id) : null;
		if (key && payload) {
			await writeSecret(caller, key, payload);
		}
		const now = new Date();
		const db = await DB.getInstance();
		const staticHeaders = Object.keys(resolved.static_headers).length
			? sql`${JSON.stringify(resolved.static_headers)}::jsonb`
			: null;
		const secretHeaders = resolved.secret_headers.length
			? sql`${JSON.stringify(resolved.secret_headers)}::jsonb`
			: null;
		const oauthConfig = resolved.oauth_config && Object.keys(resolved.oauth_config).length
			? sql`${JSON.stringify(resolved.oauth_config)}::jsonb`
			: null;
		await db.insertInto("token_vault_integration").values({
			id,
			access_id: tree.id,
			org_id: caller.orgId,
			name: resolved.name,
			kind: resolved.kind,
			host: resolved.host,
			header_name: resolved.header_name,
			header_prefix: resolved.header_prefix,
			query_param: resolved.query_param,
			env_name: resolved.env_name,
			path_prefix: resolved.path_prefix,
			oauth_authorize_url: resolved.oauth_authorize_url,
			oauth_token_url: resolved.oauth_token_url,
			oauth_scopes: resolved.oauth_scopes,
			oauth_client_id: resolved.oauth_client_id,
			vault_key: key,
			credential_hint: oauthAttach || resolved.authNone ? null : hint(resolved.secret),
			status: oauthAttach ? "pending_auth" : "active",
			mcp_url: resolved.mcp_url,
			mcp_transport: resolved.mcp_transport,
			static_headers: staticHeaders as never,
			secret_headers: secretHeaders as never,
			catalog_id: resolved.catalog_id,
			catalog_version: resolved.catalog_version,
			logo_url: resolved.logo_url,
			oauth_config: oauthConfig as never,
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
		const machine = Boolean(caller.machineIdentityId);
		assertCliDeviceBound(caller, machine);
		const cli = !machine && isCliDpopCaller(caller);
		let broker: BrokerGrant | null = null;
		if (cli) {
			await assertManagerRole(caller);
			broker = await BrokerAgentService.authorize(caller, treeName, "inject", input.path ?? "/");
		} else if (!machine) {
			await assertAccessPrincipal(caller);
			await assertManagerRole(caller);
		}
		await TokenVaultService.assertEnabled(caller.orgId);
		const tree = await this.requireTree(caller.orgId, treeName);
		if (!machine && !cli) assertElevated(caller, tree.step_up_required);
		const host = hostOf(input.host);
		const path = input.path ?? "/";
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("token_vault_integration")
			.selectAll()
			.where("access_id", "=", tree.id)
			.execute();
		const onHost = rows.filter(row => row.host === host && row.kind !== "mcp");
		if (onHost.length === 0) {
			if (broker) await BrokerAgentService.auditGrant(broker, "allow", broker.reason);
			return { matched: false, mitm: false, headers: {}, query: {} };
		}
		// The same longest segment-boundary match for both kinds of caller: a
		// `/s` prefix never selects `/service`. Machines treat a null prefix as
		// `/` only (integrationCoversPath); a human's null prefix stays a
		// catch-all so a bare integration still matches every path on its host.
		const covers = (row: IntegrationRow) =>
			integrationCoversPath(row.path_prefix, path) || (!machine && !row.path_prefix);
		const match = onHost
			.filter(covers)
			.sort((a, b) => machineIntegrationRank(b.path_prefix) - machineIntegrationRank(a.path_prefix))[0];
		if (!match) {
			if (broker) await BrokerAgentService.auditGrant(broker, "allow", broker.reason);
			return { matched: false, mitm: true, headers: {}, query: {} };
		}
		if (match.kind === "oauth") {
			// Machine identities never receive a human's OAuth user grant.
			if (machine) return { matched: true, mitm: true, headers: {}, query: {} };
			const grant = await db
				.selectFrom("token_vault_user_credential")
				.selectAll()
				.where("integration_id", "=", match.id)
				.where("user_id", "=", caller.userId)
				.executeTakeFirst();
			if (!grant || grant.status === "pending_auth") {
				if (broker) await BrokerAgentService.auditGrant(broker, "allow", broker.reason);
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
			if (grant.status === "needs_reauth") {
				if (broker) await BrokerAgentService.auditGrant(broker, "allow", broker.reason);
				return {
					matched: true,
					mitm: true,
					pending_auth: true,
					needs_reauth: true,
					integration_id: match.id,
					authorize_url: match.oauth_authorize_url,
					headers: {},
					query: {},
				};
			}
			const token = await this.accessTokenFromGrant(caller, match, grant);
			if (!token) {
				const latest = await db
					.selectFrom("token_vault_user_credential")
					.select(["status"])
					.where("integration_id", "=", match.id)
					.where("user_id", "=", caller.userId)
					.executeTakeFirst();
				if (broker) await BrokerAgentService.auditGrant(broker, "allow", broker.reason);
				return {
					matched: true,
					mitm: true,
					pending_auth: true,
					needs_reauth: latest?.status === "needs_reauth",
					integration_id: match.id,
					authorize_url: match.oauth_authorize_url,
					headers: {},
					query: {},
				};
			}
			const oauthResult = this.materialResponse(match, token, input.query ?? {});
			if (broker) await BrokerAgentService.auditGrant(broker, "allow", broker.reason);
			return oauthResult;
		}
		const stored = match.vault_key ? await readSecret(caller, match.vault_key) : null;
		const result = this.materialResponse(match, stored?.secret ?? "", input.query ?? {});
		if (broker) await BrokerAgentService.auditGrant(broker, "allow", broker.reason);
		return result;
	}

	public static async env(caller: TokenVaultCaller, treeName: string, machinePath?: string) {
		const machine = Boolean(caller.machineIdentityId);
		assertCliDeviceBound(caller, machine);
		const cli = !machine && isCliDpopCaller(caller);
		let broker: BrokerGrant | null = null;
		if (cli) {
			await assertManagerRole(caller);
			broker = await BrokerAgentService.authorize(caller, treeName, "read", machinePath ?? "/");
		} else if (!machine) {
			await assertAccessPrincipal(caller);
			await assertManagerRole(caller);
		}
		await TokenVaultService.assertEnabled(caller.orgId);
		const tree = await this.requireTree(caller.orgId, treeName);
		if (!machine && !cli) assertElevated(caller, tree.step_up_required);
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("token_vault_integration")
			.selectAll()
			.where("access_id", "=", tree.id)
			.execute();
		const values: Record<string, string> = {};
		const mcp: Array<{
			id: string;
			name: string;
			url: string;
			transport: string;
			headers: Record<string, string>;
			query: Record<string, string>;
			injected_query_keys: string[];
		}> = [];
		const selected = machine
			? rows.filter(row => typeof machinePath === "string" && integrationCoversPath(row.path_prefix, machinePath))
			: rows;
		for (const row of selected) {
			if (row.kind === "mcp") {
				if (machine) continue;
				try {
					const material = await this.mcpMaterial(caller, row);
					if (material) mcp.push(material);
				} catch {
					// A blocked or invalid MCP URL must not drop API keys on the same tree.
				}
				continue;
			}
			if (!row.env_name) continue;
			let secret = "";
			if (row.kind === "oauth") {
				// Machine identities never receive a human's OAuth user grant.
				if (machine) continue;
				secret = await this.userAccessToken(caller, row) ?? "";
			} else if (row.vault_key) {
				secret = (await readSecret(caller, row.vault_key))?.secret ?? "";
			}
			if (secret) values[row.env_name] = secret;
		}
		if (broker) await BrokerAgentService.auditGrant(broker, "allow", broker.reason);
		return { env: values, mcp };
	}

	/**
	 * Starts (or resumes) an OAuth transaction. The state is created server-side,
	 * bound to this user and tree, single use, and expiring. A repeat start for
	 * the same user and integration reuses the pending transaction so a step-up
	 * re-login can finish it after the round trip to Atrium.
	 */
	public static async oauthStart(
		caller: TokenVaultCaller,
		treeName: string,
		integrationId: string,
		query: { redirect_uri?: string } = {},
	) {
		await assertAccessPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		const tree = await this.requireTree(caller.orgId, treeName);
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("token_vault_integration")
			.selectAll()
			.where("id", "=", integrationId)
			.where("access_id", "=", tree.id)
			.executeTakeFirst();
		if (!row || !isOAuthIntegration(row) || !row.oauth_authorize_url || !row.oauth_token_url) {
			throw new NotFoundError("OAuth integration", integrationId);
		}
		await assertSafeProviderUrl(row.oauth_authorize_url, "oauth_authorize_url");
		await assertSafeProviderUrl(row.oauth_token_url, "oauth_token_url");
		const oauthConfig = parseOAuthConfig(row.oauth_config);
		const redirectUri = query.redirect_uri
			? assertOAuthRedirectUri(query.redirect_uri, dashboardOrigin())
			: null;
		let pending = (await this.pendingOAuthState(caller, row.id)) ?? (await this.createOAuthState(caller, tree.id, row.id));
		if (redirectUri && pending.redirect_uri && pending.redirect_uri !== redirectUri) {
			pending = await this.patchOAuthState(pending.id, { redirect_uri: redirectUri, oauth_client_id: null });
		} else if (redirectUri && pending.redirect_uri !== redirectUri) {
			pending = await this.patchOAuthState(pending.id, { redirect_uri: redirectUri });
		}
		if (oauthConfig.dcr && !pending.oauth_client_id && !row.oauth_client_id) {
			if (!redirectUri && !pending.redirect_uri) {
				throw new ValidationError("The OAuth redirect URI is not valid.", "ACCESS_OAUTH_REDIRECT_INVALID");
			}
			const registered = await this.registerOAuthClient(
				oauthConfig,
				redirectUri ?? pending.redirect_uri ?? "",
			);
			if (registered.clientSecret) {
				await writeSecret(caller, dcrClientSecretKey(row.id, pending.id), { secret: registered.clientSecret });
			}
			pending = await this.patchOAuthState(pending.id, {
				redirect_uri: redirectUri ?? pending.redirect_uri,
				oauth_client_id: registered.clientId,
			});
		}
		if (tree.step_up_required && !isElevated(caller)) {
			throw new StepUpRequiredError(pending.id, row.id);
		}
		const clientId = pending.oauth_client_id || row.oauth_client_id;
		const url = new URL(row.oauth_authorize_url);
		url.searchParams.set("response_type", "code");
		if (clientId) url.searchParams.set("client_id", clientId);
		url.searchParams.set("state", pending.id);
		const storedRedirect = pending.redirect_uri ?? redirectUri;
		if (storedRedirect) url.searchParams.set("redirect_uri", storedRedirect);
		const scopeKey = oauthConfig.scope_param === "user_scope" ? "user_scope" : "scope";
		if (row.oauth_scopes) url.searchParams.set(scopeKey, row.oauth_scopes);
		if (oauthConfig.resource) url.searchParams.set("resource", oauthConfig.resource);
		url.searchParams.set("code_challenge", await pkceChallenge(pending.code_verifier));
		url.searchParams.set("code_challenge_method", "S256");
		return { integration_id: row.id, status: "pending_auth" as const, authorize_url: url.toString(), state: pending.id };
	}

	public static async oauthCallback(
		caller: TokenVaultCaller,
		treeName: string,
		integrationId: string,
		body: { code?: string; redirect_uri?: string; state?: string },
	) {
		await assertAccessPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		const tree = await this.requireTree(caller.orgId, treeName);
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("token_vault_integration")
			.selectAll()
			.where("id", "=", integrationId)
			.where("access_id", "=", tree.id)
			.executeTakeFirst();
		if (!row || !isOAuthIntegration(row) || !row.oauth_token_url) throw new NotFoundError("OAuth integration", integrationId);
		const stateId = clean(body.state, 200);
		if (!stateId) throw new ForbiddenError("The OAuth state is missing.", "ACCESS_OAUTH_STATE_INVALID");
		const pending = await db
			.selectFrom("access_tree_oauth_state")
			.selectAll()
			.where("id", "=", stateId)
			.executeTakeFirst();
		if (!pending) throw new ForbiddenError("The OAuth state is not valid.", "ACCESS_OAUTH_STATE_INVALID");
		if (pending.user_id !== caller.userId || pending.access_id !== tree.id || pending.integration_id !== row.id) {
			throw new ForbiddenError("The OAuth state is not valid for this request.", "ACCESS_OAUTH_STATE_FORBIDDEN");
		}
		if (pending.consumed_at) throw new ForbiddenError("The OAuth state was already used.", "ACCESS_OAUTH_STATE_CONSUMED");
		if (pending.expires_at.getTime() <= Date.now()) {
			throw new ForbiddenError("The OAuth state has expired.", "ACCESS_OAUTH_STATE_EXPIRED");
		}
		if (tree.step_up_required && !isElevated(caller)) {
			throw new ForbiddenError("Step-up authentication is required.", "STEP_UP_REQUIRED");
		}
		const oauthConfig = parseOAuthConfig(row.oauth_config);
		const bodyRedirect = body.redirect_uri ? assertOAuthRedirectUri(body.redirect_uri, dashboardOrigin()) : null;
		if (bodyRedirect && pending.redirect_uri && bodyRedirect !== pending.redirect_uri) {
			throw new ValidationError("The OAuth redirect URI is not valid.", "ACCESS_OAUTH_REDIRECT_INVALID");
		}
		const redirectUri = bodyRedirect ?? pending.redirect_uri ?? "";
		const clientId = pending.oauth_client_id || row.oauth_client_id || "";
		let clientSecret = "";
		if (oauthConfig.token_auth !== "none") {
			// A missing secret must not burn the state or send a request with an empty secret.
			clientSecret = await resolveOAuthClientSecret(caller, row, oauthConfig, null, pending);
		}
		// Single use: the state is burned before any outbound request goes out.
		const now = new Date();
		const consumed = await db
			.updateTable("access_tree_oauth_state")
			.set({ consumed_at: now })
			.where("id", "=", stateId)
			.where("consumed_at", "is", null)
			.where("user_id", "=", caller.userId)
			.where("access_id", "=", tree.id)
			.where("integration_id", "=", row.id)
			.where("expires_at", ">", now)
			.executeTakeFirst();
		if (!consumed || Number(consumed.numUpdatedRows ?? 0n) === 0) {
			throw await oauthStateConsumeError(stateId, caller.userId, tree.id, row.id);
		}
		const params = new URLSearchParams({
			code: body.code ?? "",
			grant_type: "authorization_code",
			code_verifier: pending.code_verifier,
		});
		if (redirectUri) params.set("redirect_uri", redirectUri);
		if (clientId) params.set("client_id", clientId);
		if (clientSecret) params.set("client_secret", clientSecret);
		if (oauthConfig.resource) params.set("resource", oauthConfig.resource);
		const response = await safeProviderFetch(
			oauthFetch,
			row.oauth_token_url,
			{
				method: "POST",
				headers: { "content-type": "application/x-www-form-urlencoded" },
				body: params,
			},
			"oauth_token_url",
		);
		if (!response.ok) {
			throw new ValidationError("The provider did not return a token.", "ACCESS_OAUTH_FAILED");
		}
		const token = parseOAuthTokenResponse(await readJsonBody(response));
		if (!token) {
			throw new ValidationError("The provider did not return a token.", "ACCESS_OAUTH_FAILED");
		}
		const key = vaultKeyFor(row.id, caller.userId);
		const grantPayload: StoredSecret = {
			access_token: token.access_token,
			refresh_token: token.refresh_token,
			expires_at: expiresAtFromExpiresIn(token.expires_in),
			oauth_client_id: clientId || undefined,
			oauth_client_secret: pending.oauth_client_id && clientSecret ? clientSecret : undefined,
		};
		await writeSecret(caller, key, grantPayload);
		const recordedAt = new Date();
		await db
			.insertInto("token_vault_user_credential")
			.values({
				id: randomUUID(),
				integration_id: row.id,
				user_id: caller.userId,
				vault_key: key,
				status: "active",
				created_at: recordedAt,
				updated_at: recordedAt,
			})
			.onConflict(conflict => conflict.columns(["integration_id", "user_id"]).doUpdateSet({
				vault_key: key,
				status: "active",
				updated_at: recordedAt,
			}))
			.execute();
		return { integration_id: row.id, status: "active" as const };
	}

	private static async pendingOAuthState(caller: TokenVaultCaller, integrationId: string) {
		const db = await DB.getInstance();
		return db
			.selectFrom("access_tree_oauth_state")
			.selectAll()
			.where("integration_id", "=", integrationId)
			.where("user_id", "=", caller.userId)
			.where("consumed_at", "is", null)
			.where("expires_at", ">", new Date())
			.orderBy("created_at", "desc")
			.executeTakeFirst();
	}

	private static async createOAuthState(caller: TokenVaultCaller, accessId: string, integrationId: string) {
		const db = await DB.getInstance();
		const now = new Date();
		// Prune spent and stale transactions for this caller and integration.
		await db
			.deleteFrom("access_tree_oauth_state")
			.where("integration_id", "=", integrationId)
			.where("user_id", "=", caller.userId)
			.where("consumed_at", "is not", null)
			.execute();
		await db
			.deleteFrom("access_tree_oauth_state")
			.where("integration_id", "=", integrationId)
			.where("user_id", "=", caller.userId)
			.where("expires_at", "<=", now)
			.execute();
		for (let attempt = 0; attempt < 2; attempt++) {
			const row: OAuthStateRow = {
				id: randomUUID(),
				org_id: caller.orgId,
				access_id: accessId,
				integration_id: integrationId,
				user_id: caller.userId,
				code_verifier: randomBytes(32).toString("base64url"),
				redirect_uri: null,
				oauth_client_id: null,
				created_at: now,
				expires_at: new Date(now.getTime() + OAUTH_STATE_TTL_MS),
				consumed_at: null,
			};
			try {
				await db.insertInto("access_tree_oauth_state").values(row).execute();
				return row;
			} catch (error) {
				// Migration 049 makes a pending transaction unique per
				// (integration_id, user_id). A concurrent start won the race:
				// reuse its pending row instead of failing the call.
				if (!isUniqueViolation(error)) throw error;
				const winner = await this.pendingOAuthState(caller, integrationId);
				if (winner) return winner;
			}
		}
		throw new ForbiddenError("The OAuth state is not available.", "ACCESS_OAUTH_STATE_INVALID");
	}

	private static async visibleIntegrations(caller: TokenVaultCaller, accessId?: string) {
		const db = await DB.getInstance();
		const includeHint = await TokenVaultService.userHasPermission(
			caller.userId,
			caller.orgId,
			"configure_token_vault",
		);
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
				isOAuthIntegration(row) ? statusByIntegration.get(row.id) ?? "pending_auth" : undefined,
				includeHint,
			),
		}));
	}

	private static async patchOAuthState(
		id: string,
		patch: { redirect_uri?: string | null; oauth_client_id?: string | null },
	) {
		const db = await DB.getInstance();
		await db.updateTable("access_tree_oauth_state").set(patch).where("id", "=", id).execute();
		return db.selectFrom("access_tree_oauth_state").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
	}

	private static async registerOAuthClient(
		oauthConfig: ConnectorOAuthConfig,
		redirectUri: string,
	): Promise<{ clientId: string; clientSecret: string }> {
		const endpoint = oauthConfig.registration_endpoint;
		if (!endpoint) {
			throw new ValidationError("The provider did not return a token.", "ACCESS_OAUTH_FAILED");
		}
		await assertSafeProviderUrl(endpoint, "oauth_registration_url");
		const response = await safeProviderFetch(
			oauthFetch,
			endpoint,
			{
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					client_name: "EnvSync",
					redirect_uris: [redirectUri],
					grant_types: ["authorization_code", "refresh_token"],
					response_types: ["code"],
					token_endpoint_auth_method: oauthConfig.token_auth === "none" ? "none" : "client_secret_post",
				}),
			},
			"oauth_registration_url",
		);
		if (!response.ok) {
			throw new ValidationError("The provider did not return a token.", "ACCESS_OAUTH_FAILED");
		}
		const body = await readJsonBody(response);
		const record = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
		const clientId = typeof record?.client_id === "string" ? record.client_id.trim() : "";
		if (!clientId) {
			throw new ValidationError("The provider did not return a token.", "ACCESS_OAUTH_FAILED");
		}
		const issuedSecret = typeof record?.client_secret === "string" ? record.client_secret.trim() : "";
		return {
			clientId,
			clientSecret: issuedSecret && oauthConfig.token_auth !== "none" ? issuedSecret : "",
		};
	}

	private static async markGrantNeedsReauth(integrationId: string, userId: string) {
		const db = await DB.getInstance();
		await db
			.updateTable("token_vault_user_credential")
			.set({ status: "needs_reauth", updated_at: new Date() })
			.where("integration_id", "=", integrationId)
			.where("user_id", "=", userId)
			.execute();
	}

	private static async userAccessToken(caller: TokenVaultCaller, row: IntegrationRow): Promise<string | null> {
		const db = await DB.getInstance();
		const grant = await db
			.selectFrom("token_vault_user_credential")
			.selectAll()
			.where("integration_id", "=", row.id)
			.where("user_id", "=", caller.userId)
			.where("status", "=", "active")
			.executeTakeFirst();
		if (!grant) return null;
		return this.accessTokenFromGrant(caller, row, grant);
	}

	private static async accessTokenFromGrant(
		caller: TokenVaultCaller,
		row: IntegrationRow,
		grant: { vault_key: string; user_id: string; integration_id: string },
	): Promise<string | null> {
		const stored = await readSecret(caller, grant.vault_key);
		if (!stored?.access_token) return null;
		if (!accessTokenNeedsRefresh(stored.expires_at)) return stored.access_token;
		return this.refreshUserGrant(caller, row, grant, stored);
	}

	private static async refreshUserGrant(
		caller: TokenVaultCaller,
		row: IntegrationRow,
		grant: { vault_key: string; user_id: string; integration_id: string },
		stored: StoredSecret,
	): Promise<string | null> {
		const key = grant.vault_key;
		const pending = refreshInflight.get(key);
		if (pending) return pending;
		const run = this.performRefresh(caller, row, grant, stored).finally(() => {
			if (refreshInflight.get(key) === run) refreshInflight.delete(key);
		});
		refreshInflight.set(key, run);
		return run;
	}

	private static async latestGrantSecret(
		caller: TokenVaultCaller,
		vaultKey: string,
		presentedRefresh: string,
	): Promise<string | null> {
		const latest = await readSecret(caller, vaultKey);
		if (!latest?.access_token) return null;
		if (latest.refresh_token && latest.refresh_token !== presentedRefresh) {
			return latest.access_token;
		}
		return null;
	}

	private static async performRefresh(
		caller: TokenVaultCaller,
		row: IntegrationRow,
		grant: { vault_key: string; user_id: string; integration_id: string },
		stored: StoredSecret,
	): Promise<string | null> {
		if (!stored.refresh_token || !row.oauth_token_url) {
			await this.markGrantNeedsReauth(grant.integration_id, grant.user_id);
			return null;
		}
		const presentedRefresh = stored.refresh_token;
		const oauthConfig = parseOAuthConfig(row.oauth_config);
		const params = new URLSearchParams({
			grant_type: "refresh_token",
			refresh_token: presentedRefresh,
		});
		const clientId = stored.oauth_client_id || row.oauth_client_id || "";
		if (clientId) params.set("client_id", clientId);
		if (oauthConfig.resource) params.set("resource", oauthConfig.resource);
		if (oauthConfig.token_auth !== "none") {
			try {
				params.set("client_secret", await resolveOAuthClientSecret(caller, row, oauthConfig, stored));
			} catch {
				const raced = await this.latestGrantSecret(caller, grant.vault_key, presentedRefresh);
				if (raced) return raced;
				await this.markGrantNeedsReauth(grant.integration_id, grant.user_id);
				return null;
			}
		}
		let response: Response;
		try {
			response = await safeProviderFetch(
				oauthFetch,
				row.oauth_token_url,
				{
					method: "POST",
					headers: { "content-type": "application/x-www-form-urlencoded" },
					body: params,
				},
				"oauth_token_url",
			);
		} catch {
			return this.latestGrantSecret(caller, grant.vault_key, presentedRefresh);
		}
		if (!response.ok) {
			const raced = await this.latestGrantSecret(caller, grant.vault_key, presentedRefresh);
			if (raced) return raced;
			if (response.status === 400 || response.status === 401) {
				await this.markGrantNeedsReauth(grant.integration_id, grant.user_id);
			}
			return null;
		}
		const token = parseOAuthTokenResponse(await readJsonBody(response));
		if (!token) {
			const raced = await this.latestGrantSecret(caller, grant.vault_key, presentedRefresh);
			if (raced) return raced;
			await this.markGrantNeedsReauth(grant.integration_id, grant.user_id);
			return null;
		}
		const next: StoredSecret = {
			access_token: token.access_token,
			refresh_token: token.refresh_token ?? stored.refresh_token,
			expires_at: expiresAtFromExpiresIn(token.expires_in) ?? stored.expires_at,
			oauth_client_id: stored.oauth_client_id || row.oauth_client_id || undefined,
			oauth_client_secret: stored.oauth_client_secret,
		};
		await writeSecret(caller, grant.vault_key, next);
		return next.access_token ?? null;
	}

	private static async mcpMaterial(caller: TokenVaultCaller, row: IntegrationRow) {
		if (!row.mcp_url) {
			throw new ValidationError("An MCP URL is required.", "ACCESS_MCP_URL_INVALID");
		}
		await assertSafeMcpUrl(row.mcp_url, "mcp_url");
		let secret = "";
		if (isOAuthIntegration(row)) {
			secret = await this.userAccessToken(caller, row) ?? "";
			if (!secret) return null;
		} else {
			secret = row.vault_key ? (await readSecret(caller, row.vault_key))?.secret ?? "" : "";
		}
		const headers = { ...asHeaderMap(row.static_headers) };
		if (row.header_name && secret) {
			headers[row.header_name] = `${row.header_prefix ?? ""}${secret}`;
		}
		for (const extra of asSecretHeaders(row.secret_headers)) {
			if (secret) headers[extra.name] = `${extra.prefix}${secret}`;
		}
		const query: Record<string, string> = {};
		const injectedQueryKeys: string[] = [];
		if (row.query_param && secret) {
			query[row.query_param] = secret;
			injectedQueryKeys.push(row.query_param);
		}
		return {
			id: row.id,
			name: row.name,
			url: row.mcp_url,
			transport: row.mcp_transport ?? "streamable-http",
			headers,
			query,
			injected_query_keys: injectedQueryKeys,
		};
	}

	private static materialResponse(row: IntegrationRow, secret: string, query: Record<string, string>) {
		const headers: Record<string, string> = { ...asHeaderMap(row.static_headers) };
		const nextQuery = { ...query };
		const injectedQueryKeys: string[] = [];
		if (row.header_name && secret) {
			const prefix = row.header_prefix ?? "";
			headers[row.header_name] = `${prefix}${secret}`;
		}
		for (const extra of asSecretHeaders(row.secret_headers)) {
			if (secret) headers[extra.name] = `${extra.prefix}${secret}`;
		}
		if (row.query_param && secret) {
			nextQuery[row.query_param] = secret;
			injectedQueryKeys.push(row.query_param);
		}
		// The rest of nextQuery is the request's own query echoed back.
		// injected_query_keys names what this call added, so the broker can
		// cache those keys and only those keys.
		return {
			matched: true,
			mitm: true,
			pending_auth: false,
			integration: row.name,
			headers,
			query: nextQuery,
			injected_query_keys: injectedQueryKeys,
		};
	}

	/** Application and environment stamped on the tree. Machine calls use this instead of the request body. */
	public static async machineScope(orgId: string, name: string): Promise<{ appId: string | null; envTypeId: string | null }> {
		const tree = await this.requireTree(orgId, name);
		return { appId: tree.app_id, envTypeId: tree.env_type_id };
	}

	/**
	 * Same-org project stamp. An environment requires an application. A foreign
	 * application or a mismatched environment is ACCESS_TREE_SCOPE_INVALID.
	 */
	private static async assertTreeScope(
		orgId: string,
		input: { appId: string | null; envTypeId: string | null },
	): Promise<{ appId: string | null; envTypeId: string | null }> {
		const db = await DB.getInstance();
		const appId = input.appId;
		const envTypeId = input.envTypeId;
		if (envTypeId && !appId) {
			throw new ValidationError(
				"An application is required when an environment is set.",
				"ACCESS_TREE_SCOPE_INVALID",
			);
		}
		if (appId) {
			const app = await db
				.selectFrom("app")
				.select("id")
				.where("id", "=", appId)
				.where("org_id", "=", orgId)
				.executeTakeFirst();
			if (!app) {
				throw new ValidationError(
					"The application is not in this organization.",
					"ACCESS_TREE_SCOPE_INVALID",
				);
			}
		}
		if (envTypeId && appId) {
			const env = await db
				.selectFrom("env_type")
				.select(["id", "app_id"])
				.where("id", "=", envTypeId)
				.where("org_id", "=", orgId)
				.executeTakeFirst();
			if (!env || env.app_id !== appId) {
				throw new ValidationError(
					"The environment is not in this application.",
					"ACCESS_TREE_SCOPE_INVALID",
				);
			}
		}
		return { appId, envTypeId };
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
