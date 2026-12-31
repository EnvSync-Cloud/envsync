import * as openid from "openid-client";

import { managementToken } from "@/helpers/atrium-management";
import { config } from "@/utils/env";

const internalBase = () => config.ATRIUM_INTERNAL_URL.replace(/\/$/, "");
const publicBase = () => config.ATRIUM_PUBLIC_URL.replace(/\/$/, "");
const issuer = () => config.ATRIUM_ISSUER.replace(/\/$/, "");

export const getIdentityInternalBaseUrl = () => internalBase();
export const getIdentityPublicBaseUrl = () => publicBase();
export const getIdentityIssuer = () => issuer();
export const publicTokenEndpoint = () => `${issuer()}/oauth/token`;

export interface IdentityTokenSet {
	id_token?: string;
	access_token: string;
	refresh_token?: string;
	scope?: string;
	expires_in?: number;
	refresh_expires_in?: number;
	token_type?: string;
}

export interface DirectoryUserCreate {
	userName: string;
	email: string;
	firstName: string;
	lastName: string;
	password?: string;
	passwordEnabled?: boolean;
}

export interface DirectoryUserRecord {
	id: string;
	username?: string;
	email?: string;
	firstName?: string;
	lastName?: string;
	enabled?: boolean;
	hasPassword?: boolean;
}

export interface DirectoryPasskey {
	id: string;
	name: string;
	created_at: string;
	last_used_at?: string | null;
	transports?: string;
	aaguid?: string;
}

export interface DirectoryPasskeyBegin {
	challenge_id: string;
	publicKey: Record<string, unknown>;
	mediation?: string;
}

interface AtriumUser {
	id: string;
	username?: string;
	email?: string;
	given_name?: string;
	family_name?: string;
	disabled?: boolean;
	has_password?: boolean;
}

function ensureNonEmptyName(value: string, fallback: string): string {
	const trimmed = String(value ?? "").trim();
	return trimmed.length > 0 ? trimmed.slice(0, 255) : fallback;
}

function mapUser(user: AtriumUser): DirectoryUserRecord {
	return {
		id: user.id,
		username: user.username,
		email: user.email,
		firstName: user.given_name,
		lastName: user.family_name,
		enabled: user.disabled !== true,
		hasPassword: user.has_password === true,
	};
}

async function managementFetch(path: string, options: RequestInit = {}) {
	const token = await managementToken();
	return fetch(`${internalBase()}/api${path}`, {
		...options,
		headers: {
			Authorization: `Bearer ${token}`,
			"Content-Type": "application/json",
			...(options.headers as Record<string, string> | undefined),
		},
		signal: options.signal ?? AbortSignal.timeout(10_000),
	});
}

async function readUserResponse(res: Response): Promise<DirectoryUserRecord | null> {
	if (res.status === 404) return null;
	if (!res.ok) {
		throw new Error(`Atrium user request failed: ${res.status} ${await res.text()}`);
	}
	return mapUser((await res.json()) as AtriumUser);
}

export async function getDirectoryUserById(userId: string): Promise<DirectoryUserRecord | null> {
	return readUserResponse(await managementFetch(`/users/${encodeURIComponent(userId)}`));
}

export async function findDirectoryUserByUsername(username: string): Promise<DirectoryUserRecord | null> {
	const res = await managementFetch(`/users?username=${encodeURIComponent(username)}`);
	if (!res.ok) {
		throw new Error(`Atrium user lookup failed: ${res.status} ${await res.text()}`);
	}
	const users = (await res.json()) as AtriumUser[];
	const match = users.find(user => user.username === username) ?? null;
	return match ? mapUser(match) : null;
}

export async function directoryUserHasPassword(userId: string): Promise<boolean> {
	const user = await getDirectoryUserById(userId);
	return user?.hasPassword === true;
}

export async function createDirectoryUser(payload: DirectoryUserCreate) {
	const withPassword = payload.passwordEnabled !== false && Boolean(payload.password);
	const body: Record<string, unknown> = {
		username: payload.userName,
		email: payload.email,
		email_verified: true,
		given_name: ensureNonEmptyName(payload.firstName, "User"),
		family_name: ensureNonEmptyName(payload.lastName, "-"),
	};
	if (withPassword && payload.password) {
		body.password = payload.password;
	} else {
		body.migration_pending = payload.passwordEnabled !== false;
	}

	const res = await managementFetch("/users", {
		method: "POST",
		body: JSON.stringify(body),
	});
	if (!res.ok) {
		throw new Error(`Atrium create user failed: ${res.status} ${await res.text()}`);
	}
	const created = mapUser((await res.json()) as AtriumUser);
	if (!created.id) throw new Error("Atrium create user succeeded but no user id was returned");
	return { id: created.id };
}

export async function updateDirectoryUser(
	userId: string,
	payload: { firstName?: string; lastName?: string; email?: string },
) {
	const body: Record<string, string> = {};
	if (payload.email !== undefined) body.email = payload.email;
	if (payload.firstName !== undefined) body.given_name = ensureNonEmptyName(payload.firstName, "User");
	if (payload.lastName !== undefined) body.family_name = ensureNonEmptyName(payload.lastName, "-");
	const res = await managementFetch(`/users/${encodeURIComponent(userId)}`, {
		method: "PATCH",
		body: JSON.stringify(body),
	});
	if (!res.ok) {
		throw new Error(`Atrium update user failed: ${res.status} ${await res.text()}`);
	}
}

export async function deleteDirectoryUser(userId: string) {
	const res = await managementFetch(`/users/${encodeURIComponent(userId)}`, { method: "DELETE" });
	if (!res.ok && res.status !== 404) {
		throw new Error(`Atrium delete user failed: ${res.status} ${await res.text()}`);
	}
}

export async function sendDirectoryPasswordReset(userId: string) {
	const res = await managementFetch(`/users/${encodeURIComponent(userId)}/password/reset-email`, {
		method: "POST",
	});
	if (res.status === 409) {
		throw new Error("Atrium user has no password");
	}
	if (!res.ok) {
		throw new Error(`Atrium password reset failed: ${res.status} ${await res.text()}`);
	}
}

export async function setDirectoryUserPassword(userId: string, password: string) {
	const res = await managementFetch(`/users/${encodeURIComponent(userId)}/password`, {
		method: "POST",
		body: JSON.stringify({ password }),
	});
	if (!res.ok) {
		throw new Error(`Atrium set password failed: ${res.status} ${await res.text()}`);
	}
}

export async function getDirectoryMfaEnabled(userId: string): Promise<boolean> {
	const res = await managementFetch(`/users/${encodeURIComponent(userId)}/mfa/status`);
	if (!res.ok) {
		throw new Error(`Atrium MFA status failed: ${res.status}`);
	}
	const data = (await res.json()) as { mfa_enabled?: boolean };
	return data.mfa_enabled === true;
}

export async function beginDirectoryMfa(userId: string): Promise<{
	otpauth_url: string;
	qr_image: string;
	secret: string;
}> {
	const res = await managementFetch(`/users/${encodeURIComponent(userId)}/mfa/enable`, {
		method: "POST",
	});
	if (!res.ok) {
		throw new Error(`Atrium MFA setup failed: ${res.status}`);
	}
	const data = (await res.json()) as { qr_uri?: string; qr_base64?: string; secret?: string };
	return {
		otpauth_url: data.qr_uri ?? "",
		qr_image: data.qr_base64 ? `data:image/png;base64,${data.qr_base64}` : "",
		secret: data.secret ?? "",
	};
}

export async function confirmDirectoryMfa(userId: string, code: string) {
	const res = await managementFetch(`/users/${encodeURIComponent(userId)}/mfa/verify`, {
		method: "POST",
		body: JSON.stringify({ code }),
	});
	if (!res.ok) {
		throw new Error(`Atrium MFA confirm failed: ${res.status}`);
	}
}

export async function disableDirectoryMfa(userId: string) {
	const res = await managementFetch(`/users/${encodeURIComponent(userId)}/mfa/disable`, {
		method: "POST",
	});
	if (!res.ok) {
		throw new Error(`Atrium MFA disable failed: ${res.status}`);
	}
}

function asDirectoryPasskey(raw: unknown): DirectoryPasskey | null {
	if (!raw || typeof raw !== "object") return null;
	const row = raw as Record<string, unknown>;
	if (typeof row.id !== "string" || row.id.length === 0) return null;
	return {
		id: row.id,
		name: typeof row.name === "string" && row.name.trim().length > 0 ? row.name : "Passkey",
		created_at: typeof row.created_at === "string" ? row.created_at : "",
		last_used_at:
			typeof row.last_used_at === "string"
				? row.last_used_at
				: row.last_used_at === null
					? null
					: undefined,
		transports: typeof row.transports === "string" ? row.transports : undefined,
		aaguid: typeof row.aaguid === "string" ? row.aaguid : undefined,
	};
}

export async function listDirectoryPasskeys(userId: string): Promise<DirectoryPasskey[]> {
	const res = await managementFetch(`/users/${encodeURIComponent(userId)}/passkeys`);
	if (res.status === 404) return [];
	if (!res.ok) {
		throw new Error(`Atrium passkey list failed: ${res.status}`);
	}
	const data = (await res.json()) as unknown;
	if (!Array.isArray(data)) return [];
	return data.map(asDirectoryPasskey).filter((row): row is DirectoryPasskey => row !== null);
}

export async function beginDirectoryPasskey(userId: string): Promise<DirectoryPasskeyBegin> {
	const res = await managementFetch(`/users/${encodeURIComponent(userId)}/passkeys/register/begin`, {
		method: "POST",
		body: "{}",
	});
	if (!res.ok) {
		throw new Error(`Atrium passkey setup failed: ${res.status}`);
	}
	const data = (await res.json()) as Record<string, unknown>;
	const challengeId = typeof data.challenge_id === "string" ? data.challenge_id : "";
	const publicKey =
		data.publicKey && typeof data.publicKey === "object"
			? (data.publicKey as Record<string, unknown>)
			: {};
	if (!challengeId) {
		throw new Error("Atrium passkey setup failed: missing challenge");
	}
	return {
		challenge_id: challengeId,
		publicKey,
		mediation: typeof data.mediation === "string" ? data.mediation : undefined,
	};
}

export async function finishDirectoryPasskey(
	userId: string,
	challengeId: string,
	credential: unknown,
	name?: string,
): Promise<DirectoryPasskey> {
	const res = await managementFetch(`/users/${encodeURIComponent(userId)}/passkeys/register/finish`, {
		method: "POST",
		body: JSON.stringify({ challenge_id: challengeId, credential, name }),
	});
	if (!res.ok) {
		throw new Error(`Atrium passkey finish failed: ${res.status}`);
	}
	const passkey = asDirectoryPasskey(await res.json());
	if (!passkey) {
		throw new Error("Atrium passkey finish failed: invalid response");
	}
	return passkey;
}

export async function renameDirectoryPasskey(userId: string, passkeyId: string, name: string) {
	const res = await managementFetch(
		`/users/${encodeURIComponent(userId)}/passkeys/${encodeURIComponent(passkeyId)}`,
		{
			method: "PATCH",
			body: JSON.stringify({ name }),
		},
	);
	if (!res.ok) {
		throw new Error(`Atrium passkey rename failed: ${res.status}`);
	}
}

export async function deleteDirectoryPasskey(userId: string, passkeyId: string) {
	const res = await managementFetch(
		`/users/${encodeURIComponent(userId)}/passkeys/${encodeURIComponent(passkeyId)}`,
		{ method: "DELETE" },
	);
	if (!res.ok) {
		throw new Error(`Atrium passkey delete failed: ${res.status}`);
	}
}

export class AtriumHTTPError extends Error {
	readonly status: number;
	readonly body: string;

	constructor(operation: string, status: number, body: string) {
		super(`${operation} failed: ${status} ${body}`);
		this.name = "AtriumHTTPError";
		this.status = status;
		this.body = body;
	}
}

async function tokenRequest(
	body: URLSearchParams,
	dpopProof?: string,
	dpopBind?: string,
): Promise<IdentityTokenSet> {
	const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
	if (dpopProof) headers.DPoP = dpopProof;
	if (dpopBind) headers["DPoP-Bind"] = dpopBind;
	const res = await fetch(`${internalBase()}/oauth/token`, {
		method: "POST",
		headers,
		body,
		signal: AbortSignal.timeout(10_000),
	});
	if (!res.ok) {
		throw new AtriumHTTPError("Atrium token request", res.status, await res.text());
	}
	return (await res.json()) as IdentityTokenSet;
}

export async function exchangeAuthorizationCode(
	code: string,
	redirectUri: string,
	clientId: string,
	clientSecret: string,
	dpopProof?: string,
	codeVerifier?: string,
): Promise<IdentityTokenSet> {
	const body = new URLSearchParams({
		grant_type: "authorization_code",
		code,
		redirect_uri: redirectUri,
		client_id: clientId,
		client_secret: clientSecret,
	});
	if (codeVerifier) body.set("code_verifier", codeVerifier);
	return tokenRequest(body, dpopProof);
}

export type DirectoryOAuthClient = {
	clientId: string;
	clientSecret?: string;
};

export async function revokeDirectoryToken(
	token: string,
	hint: "access_token" | "refresh_token" = "refresh_token",
	client?: DirectoryOAuthClient,
) {
	const clientId = client?.clientId ?? config.ATRIUM_WEB_CLIENT_ID;
	const clientSecret = client ? client.clientSecret : config.ATRIUM_WEB_CLIENT_SECRET;
	const params = new URLSearchParams({
		token,
		token_type_hint: hint,
		client_id: clientId,
	});
	if (clientSecret) {
		params.set("client_secret", clientSecret);
	}
	const res = await fetch(`${internalBase()}/oauth/revoke`, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: params,
		signal: AbortSignal.timeout(10_000),
	});
	if (!res.ok) {
		throw new Error(`Atrium revoke failed: ${res.status} ${await res.text()}`);
	}
}

export async function refreshDirectoryToken(
	refreshToken: string,
	clientId: string,
	clientSecret: string,
	dpopProof?: string,
	dpopBind?: string,
): Promise<IdentityTokenSet> {
	return tokenRequest(new URLSearchParams({
		grant_type: "refresh_token",
		refresh_token: refreshToken,
		client_id: clientId,
		client_secret: clientSecret,
	}), dpopProof, dpopBind);
}

export async function passwordGrantLogin(
	username: string,
	password: string,
	clientId = config.ATRIUM_E2E_CLIENT_ID || config.ATRIUM_WEB_CLIENT_ID,
	clientSecret?: string,
	dpopProof?: string,
): Promise<IdentityTokenSet> {
	const body = new URLSearchParams({
		grant_type: "password",
		client_id: clientId,
		username,
		password,
		scope: "openid email profile",
	});
	if (clientSecret) body.set("client_secret", clientSecret);
	return tokenRequest(body, dpopProof);
}

export type CliDeviceAuthorization = {
	device_code: string;
	user_code: string;
	verification_uri: string;
	verification_uri_complete: string;
	expires_in: number;
	interval: number;
	client_id: string;
	token_endpoint: string;
};

/**
 * Device-code step-up for the registered `envsync-cli` client.
 * That client has no redirect URI and only the device-code grant, so a browser
 * authorization-code callback cannot be bound to the CLI DPoP key.
 * Scope is step-up only; the long-lived CLI login is a separate grant.
 */
async function startCliDeviceAuthorizationWithScope(scope: string): Promise<CliDeviceAuthorization> {
	const clientId = config.ATRIUM_CLI_CLIENT_ID;
	const authConfig = await openid.discovery(
		new URL(`${getIdentityIssuer()}/.well-known/openid-configuration`),
		clientId,
		{ client_id: clientId, redirect_uris: [] },
		openid.None(),
		{ execute: [openid.allowInsecureRequests] },
	);
	const started = await openid.initiateDeviceAuthorization(authConfig, { scope });
	const tokenEndpoint = authConfig.serverMetadata().token_endpoint;
	const verification = started.verification_uri_complete || started.verification_uri;
	if (!started.device_code || !verification || !tokenEndpoint) {
		throw new Error("device authorization was incomplete");
	}
	return {
		device_code: started.device_code,
		user_code: started.user_code ?? "",
		verification_uri: started.verification_uri ?? verification,
		verification_uri_complete: verification,
		expires_in: started.expires_in ?? 600,
		interval: started.interval ?? 5,
		client_id: clientId,
		token_endpoint: tokenEndpoint,
	};
}

export async function startCliDeviceAuthorization(): Promise<CliDeviceAuthorization> {
	return startCliDeviceAuthorizationWithScope("openid email profile token_vault");
}

/**
 * Device-code step-up for the registered `envsync-cli` client.
 * That client has no redirect URI and only the device-code grant, so a browser
 * authorization-code callback cannot be bound to the CLI DPoP key.
 * Scope is step-up only; the long-lived CLI login is a separate grant.
 */
export async function startCliStepUpDeviceAuthorization(): Promise<CliDeviceAuthorization> {
	return startCliDeviceAuthorizationWithScope("openid email profile step_up");
}

export { approveDeviceGrant } from "@/helpers/atrium-device-grant";
