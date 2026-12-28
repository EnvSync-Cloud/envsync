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
/** Pause between management HTTP calls. The API process leaves this at 0. */
let minIntervalMs = 0;
let nextAllowedAt = 0;

export function resetAtriumManagementTokenForTests() {
	managementTokenCache = null;
	setAtriumManagementMinInterval(0);
}

/**
 * Process-local gap between Atrium management HTTP calls.
 * `0` disables it. The backfill script sets this from `--delay-ms` / `--rps`.
 * The API process does not set it, so request handling is not paced.
 */
export function setAtriumManagementMinInterval(ms: number) {
	if (!Number.isFinite(ms) || ms <= 0) {
		minIntervalMs = 0;
		nextAllowedAt = 0;
		return;
	}
	minIntervalMs = Math.min(Math.floor(ms), 60_000);
}

async function paceAtriumManagementRequest() {
	if (minIntervalMs <= 0) return;
	const now = Date.now();
	const start = Math.max(now, nextAllowedAt);
	nextAllowedAt = start + minIntervalMs;
	const wait = start - now;
	if (wait > 0) {
		await new Promise<void>(resolve => {
			setTimeout(resolve, wait);
		});
	}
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
	await paceAtriumManagementRequest();
	const res = await fetch(`${internalBase()}/oauth/token`, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body,
		signal: signal ?? AbortSignal.timeout(10_000),
	});
	if (!res.ok) {
		const status = res.status;
		await res.body?.cancel().catch(() => undefined);
		throw new Error(`Atrium management token request failed: ${status}`);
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
		await paceAtriumManagementRequest();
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

export type AtriumManagementCall = {
	ok: boolean;
	status: number | null;
	/** Parsed JSON on a 2xx response. Never an error body. */
	body: unknown;
	/** Safe to store. No response body, email, or credential. */
	detail: string;
	missingConfig: boolean;
};

const ORG_PATH = /^\/api\/orgs(?:\/[A-Za-z0-9_.:@%-]+(?:\/members(?:\/[A-Za-z0-9_.:@%-]+)?)?)?$/;

/**
 * JSON call to the Atrium management API.
 * `path` is an organization path under `/api/orgs`. Error bodies are reduced
 * to a status and a short description. Callers must not log `body` from a
 * member list: it can contain email addresses.
 */
export async function atriumManagementCall(
	method: "GET" | "POST" | "PATCH" | "DELETE",
	path: string,
	body?: unknown,
	timeoutMs = 2_000,
): Promise<AtriumManagementCall> {
	if (!ORG_PATH.test(path)) {
		return {
			ok: false,
			status: null,
			body: null,
			detail: "Atrium path was rejected",
			missingConfig: false,
		};
	}
	if (!atriumManagementConfigured()) {
		return {
			ok: false,
			status: null,
			body: null,
			detail: "Atrium management client is not configured",
			missingConfig: true,
		};
	}
	const signal = AbortSignal.timeout(timeoutMs);
	let token: string;
	try {
		token = await managementToken(signal);
	} catch {
		return {
			ok: false,
			status: null,
			body: null,
			detail: "Atrium management token request failed",
			missingConfig: false,
		};
	}
	let response: Response;
	try {
		await paceAtriumManagementRequest();
		response = await fetch(`${internalBase()}${path}`, {
			method,
			redirect: "error",
			cache: "no-store",
			headers: {
				Authorization: `Bearer ${token}`,
				accept: "application/json",
				...(body === undefined ? {} : { "content-type": "application/json" }),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
			signal,
		});
	} catch {
		return {
			ok: false,
			status: null,
			body: null,
			detail: "Atrium management request failed",
			missingConfig: false,
		};
	}
	if (response.status >= 200 && response.status < 300) {
		const text = await response.text();
		if (text.length > 1_000_000) {
			return {
				ok: false,
				status: response.status,
				body: null,
				detail: "Atrium response was too large",
				missingConfig: false,
			};
		}
		if (!text)
			return { ok: true, status: response.status, body: null, detail: "", missingConfig: false };
		try {
			return {
				ok: true,
				status: response.status,
				body: JSON.parse(text) as unknown,
				detail: "",
				missingConfig: false,
			};
		} catch {
			return {
				ok: false,
				status: response.status,
				body: null,
				detail: "Atrium response was not JSON",
				missingConfig: false,
			};
		}
	}
	const detail = await readAtriumErrorDetail(response);
	return { ok: false, status: response.status, body: null, detail, missingConfig: false };
}

/** Keep a short error description. Drop emails and credential-shaped text. */
export function sanitizeAtriumDetail(input: string): string {
	const noEmail = input.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted]");
	const noSecret = noEmail
		.replace(/\b(bearer)\s+\S+/gi, "$1 [redacted]")
		.replace(
			/\b(client_secret|access_token|refresh_token|password|authorization|secret)\s*[:=]\s*\S+/gi,
			"$1=[redacted]",
		);
	const collapsed = noSecret.replace(/\s+/g, " ").trim();
	return collapsed.slice(0, 180);
}

async function readAtriumErrorDetail(response: Response): Promise<string> {
	let text = "";
	try {
		text = await response.text();
	} catch {
		return `HTTP ${response.status}`;
	}
	if (!text || text.length > 4_096) return `HTTP ${response.status}`;
	try {
		const parsed = JSON.parse(text) as { error?: unknown; error_description?: unknown };
		const code = typeof parsed.error === "string" ? parsed.error.slice(0, 64) : "";
		const description =
			typeof parsed.error_description === "string" ? parsed.error_description : "";
		const joined = [code, description].filter(Boolean).join(": ");
		return sanitizeAtriumDetail(joined || `HTTP ${response.status}`);
	} catch {
		return `HTTP ${response.status}`;
	}
}
