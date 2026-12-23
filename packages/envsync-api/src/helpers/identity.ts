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

async function tokenRequest(body: URLSearchParams, dpopProof?: string): Promise<IdentityTokenSet> {
	const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
	if (dpopProof) headers.DPoP = dpopProof;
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
): Promise<IdentityTokenSet> {
	return tokenRequest(new URLSearchParams({
		grant_type: "authorization_code",
		code,
		redirect_uri: redirectUri,
		client_id: clientId,
		client_secret: clientSecret,
	}), dpopProof);
}

export async function revokeDirectoryToken(token: string, hint: "access_token" | "refresh_token" = "refresh_token") {
	const body = new URLSearchParams({
		token,
		token_type_hint: hint,
		client_id: config.ATRIUM_WEB_CLIENT_ID,
		client_secret: config.ATRIUM_WEB_CLIENT_SECRET,
	});
	const res = await fetch(`${internalBase()}/oauth/revoke`, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body,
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
): Promise<IdentityTokenSet> {
	return tokenRequest(new URLSearchParams({
		grant_type: "refresh_token",
		refresh_token: refreshToken,
		client_id: clientId,
		client_secret: clientSecret,
	}), dpopProof);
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

/** Best-effort Atrium management approve of an RFC 8628 device code. */
export async function approveDeviceGrant(userCode: string, directoryUserId: string): Promise<boolean> {
	if (!userCode || !directoryUserId) return false;
	const body = JSON.stringify({ user_code: userCode, user_id: directoryUserId });
	for (const path of ["/device", "/devices/approve"]) {
		try {
			const res = await managementFetch(path, { method: "POST", body });
			if (res.ok) return true;
		} catch {
			// Try the next path. Failure here is not fatal for dashboard login.
		}
	}
	return false;
}
