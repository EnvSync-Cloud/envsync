import { config } from "@/utils/env";

const internalBase = () => config.ATRIUM_INTERNAL_URL.replace(/\/$/, "");

/**
 * Confidential password-to-authorization-code mint.
 * Atrium 0.2.0-rc.30 does not register this route. Callers must surface
 * `AtriumPasswordCodeUnsupported` and must not fall back to the password grant.
 */
export const PASSWORD_CODE_PATH = "/oauth/password-code";

export class AtriumPasswordCodeUnsupported extends Error {
	readonly endpoint: string;

	constructor(endpoint: string) {
		super(`Atrium has no confidential password-code endpoint at ${endpoint}`);
		this.name = "AtriumPasswordCodeUnsupported";
		this.endpoint = endpoint;
	}
}

export class PasswordCodeHTTPError extends Error {
	readonly status: number;
	readonly oauthError: string;
	readonly description: string;

	constructor(status: number, oauthError = "", description = "") {
		super(`Atrium password code failed: ${status}`);
		this.name = "PasswordCodeHTTPError";
		this.status = status;
		this.oauthError = oauthError;
		this.description = description;
	}
}

export async function mintPasswordAuthorizationCode(input: {
	username: string;
	password: string;
	codeChallenge: string;
	redirectUri: string;
	clientId?: string;
	clientSecret?: string;
}): Promise<{ code: string }> {
	const clientId = input.clientId ?? config.ATRIUM_WEB_CLIENT_ID;
	const clientSecret = input.clientSecret ?? config.ATRIUM_WEB_CLIENT_SECRET;
	const endpoint = `${internalBase()}${PASSWORD_CODE_PATH}`;
	const res = await fetch(endpoint, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json",
			Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
		},
		body: JSON.stringify({
			username: input.username,
			password: input.password,
			client_id: clientId,
			redirect_uri: input.redirectUri,
			code_challenge: input.codeChallenge,
			code_challenge_method: "S256",
			scope: "openid email profile",
		}),
		signal: AbortSignal.timeout(10_000),
	});
	if (res.status === 404 || res.status === 405) {
		throw new AtriumPasswordCodeUnsupported(endpoint);
	}
	const raw = await res.text();
	type PasswordCodeBody = {
		code?: unknown;
		access_token?: unknown;
		refresh_token?: unknown;
		error?: unknown;
		error_description?: unknown;
	};
	let body: PasswordCodeBody | null = null;
	try {
		body = raw ? (JSON.parse(raw) as PasswordCodeBody) : null;
	} catch {
		body = null;
	}
	if (body && (body.access_token !== undefined || body.refresh_token !== undefined)) {
		throw new PasswordCodeHTTPError(res.status);
	}
	if (!res.ok || typeof body?.code !== "string" || !body.code) {
		throw new PasswordCodeHTTPError(
			res.status,
			typeof body?.error === "string" ? body.error : "",
			typeof body?.error_description === "string" ? body.error_description : "",
		);
	}
	return { code: body.code };
}
