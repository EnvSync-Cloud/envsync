import { config } from "@/utils/env";

/**
 * Atrium management API client lookup.
 *
 * Config keys: ATRIUM_INTERNAL_URL, ATRIUM_MANAGEMENT_CLIENT_ID,
 * ATRIUM_MANAGEMENT_CLIENT_SECRET. No URL or secret is hardcoded.
 * `GET {ATRIUM_INTERNAL_URL}/api/clients/{id}` uses a client-credentials
 * token from `{ATRIUM_INTERNAL_URL}/oauth/token` with scope `management`.
 * Callers must ignore any `secret` field on the client record.
 */

const internalBase = () => config.ATRIUM_INTERNAL_URL.replace(/\/$/, "");

let managementTokenCache: { accessToken: string; expiresAt: number } | null = null;

export function resetAtriumManagementTokenForTests() {
	managementTokenCache = null;
}

/** True when management calls can be made without a hardcoded URL or secret. */
export function atriumManagementConfigured(): boolean {
	const base = config.ATRIUM_INTERNAL_URL?.trim() ?? "";
	const clientId = config.ATRIUM_MANAGEMENT_CLIENT_ID?.trim() ?? "";
	const clientSecret = config.ATRIUM_MANAGEMENT_CLIENT_SECRET?.trim() ?? "";
	if (!base || !clientId || !clientSecret) return false;
	try {
		const url = new URL(base);
		if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
			return false;
		}
		return true;
	} catch {
		return false;
	}
}

export async function managementToken(signal?: AbortSignal): Promise<string> {
	if (managementTokenCache && managementTokenCache.expiresAt > Date.now() + 30_000) {
		return managementTokenCache.accessToken;
	}

	const body = new URLSearchParams({
		grant_type: "client_credentials",
		client_id: config.ATRIUM_MANAGEMENT_CLIENT_ID,
		client_secret: config.ATRIUM_MANAGEMENT_CLIENT_SECRET,
		scope: "management",
	});
	const res = await fetch(`${internalBase()}/oauth/token`, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body,
		signal: signal ?? AbortSignal.timeout(10_000),
	});
	if (!res.ok) {
		throw new Error(`Atrium management token request failed: ${res.status} ${await res.text()}`);
	}
	const data = (await res.json()) as { access_token: string; expires_in: number };
	managementTokenCache = {
		accessToken: data.access_token,
		expiresAt: Date.now() + data.expires_in * 1000,
	};
	return data.access_token;
}

export type AtriumManagementClientResult =
	| { ok: true; status: number; body: unknown }
	| { ok: false; missingConfig: boolean };

/**
 * `GET /api/clients/{clientId}` on the Atrium management API.
 * The response body is not included in errors. Callers must ignore `secret`.
 * `missingConfig` means `ATRIUM_INTERNAL_URL` or the management client is blank.
 */
export async function fetchAtriumManagementClient(
	clientId: string,
	timeoutMs: number,
): Promise<AtriumManagementClientResult> {
	const id = clientId.trim();
	if (!id || !atriumManagementConfigured()) return { ok: false, missingConfig: true };
	const signal = AbortSignal.timeout(timeoutMs);
	try {
		const token = await managementToken(signal);
		const res = await fetch(`${internalBase()}/api/clients/${encodeURIComponent(id)}`, {
			method: "GET",
			redirect: "error",
			cache: "no-store",
			headers: {
				Authorization: `Bearer ${token}`,
				accept: "application/json",
			},
			signal,
		});
		if (res.status === 404) {
			await res.body?.cancel().catch(() => undefined);
			return { ok: true, status: 404, body: null };
		}
		if (!res.ok) {
			await res.body?.cancel().catch(() => undefined);
			return { ok: false, missingConfig: false };
		}
		const text = await res.text();
		if (text.length > 1_000_000) return { ok: false, missingConfig: false };
		try {
			return { ok: true, status: res.status, body: text ? (JSON.parse(text) as unknown) : null };
		} catch {
			return { ok: false, missingConfig: false };
		}
	} catch {
		return { ok: false, missingConfig: false };
	}
}
