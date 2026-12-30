import { type AuthCredential, getUiHarnessConfig } from "./config";
import { cookieHeader, type HttpCookie, newCookies } from "./cookies";

/** The API's own cookies, which it hands out for a password on a development install. */
export type DevSession = { cookies: HttpCookie[] };

const sessions = new Map<string, Promise<DevSession | null>>();

async function open({ email, password }: AuthCredential): Promise<DevSession | null> {
	const { apiBaseUrl } = getUiHarnessConfig();
	const query = new URLSearchParams({ email, password });
	const response = await fetch(`${apiBaseUrl}/api/access/web/dev-session?${query}`);
	const cookies = newCookies(response);
	if (response.ok && cookies.some(({ name }) => name === "access_token")) return { cookies };
	console.warn(`[ui-login] no development session: ${response.status} ${await response.text()}`);
	return null;
}

/** Null when this API doesn't give out development sessions, or doesn't know the person. */
export function devSession(credential: AuthCredential, fresh = false) {
	const known = fresh ? undefined : sessions.get(credential.email);
	const session = known ?? open(credential);
	sessions.set(credential.email, session);
	return session;
}

/**
 * Asks the API directly what is stored now. The dashboard's own calls happen on its server, so a
 * test can't watch them in the browser, and what was stored says more than what was sent.
 */
export async function askApi<T>(
	path: string,
	options: { method?: string; data?: unknown; as?: AuthCredential } = {},
): Promise<T> {
	const { apiBaseUrl, roleCredentials } = getUiHarnessConfig();
	const session = await devSession(options.as ?? roleCredentials.master);
	if (!session) throw new Error("These tests need the API's development sign-in (ATRIUM_E2E_CLIENT_ID)");
	const csrf = session.cookies.find(({ name }) => name === "envsync_csrf")?.value;
	const response = await fetch(`${apiBaseUrl}${path}`, {
		method: options.method ?? "GET",
		body: options.data === undefined ? undefined : JSON.stringify(options.data),
		headers: {
			Cookie: cookieHeader(session.cookies),
			"Content-Type": "application/json",
			...(csrf && { "X-CSRF-Token": csrf }),
		},
	});
	if (!response.ok) {
		throw new Error(`${options.method ?? "GET"} ${path} answered ${response.status}: ${await response.text()}`);
	}
	return (await response.json()) as T;
}
