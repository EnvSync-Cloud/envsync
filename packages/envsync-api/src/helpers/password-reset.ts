import { isIP } from "node:net";

import { config } from "@/utils/env";

/**
 * Public Atrium account routes. These do not use the management client.
 * `POST /api/account/password/forgot` returns the same 200 when the mailbox
 * is unknown, has no password, or was emailed a link.
 * The message link is `{issuer}/reset?token=…`, not this API.
 */
export const PASSWORD_FORGOT_PATH = "/api/account/password/forgot";
export const PASSWORD_RESET_PATH = "/api/account/password/reset";

const HOUR_MS = 60 * 60 * 1000;
const buckets = new Map<string, { count: number; resetAt: number }>();

export class PasswordResetHTTPError extends Error {
	readonly status: number;
	readonly code: string;
	readonly description: string;

	constructor(status: number, code = "", description = "") {
		super(`Atrium password reset failed: ${status}`);
		this.name = "PasswordResetHTTPError";
		this.status = status;
		this.code = code;
		this.description = description;
	}
}

export function resetPasswordResetLimitsForTests() {
	buckets.clear();
}

/**
 * Fixed window. `false` means the key is already at `max` for this hour.
 * Unknown and known mailboxes share the email key so a 429 does not reveal
 * which addresses exist.
 */
export function allowPasswordReset(key: string, max: number, now = Date.now()): boolean {
	const row = buckets.get(key);
	if (!row || row.resetAt <= now) {
		buckets.set(key, { count: 1, resetAt: now + HOUR_MS });
		return true;
	}
	if (row.count >= max) return false;
	row.count += 1;
	return true;
}

/** Only a real address is forwarded. A spoofed header must not become the Atrium peer key. */
export function passwordResetCallerIp(headers: { get(name: string): string | null }): string {
	const cf = headers.get("cf-connecting-ip")?.trim() ?? "";
	if (isIP(cf)) return cf;
	const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
	if (isIP(forwarded)) return forwarded;
	return "";
}

function atriumUrl(path: string) {
	return `${config.ATRIUM_INTERNAL_URL.replace(/\/$/, "")}${path}`;
}

async function readAtriumError(res: Response): Promise<{ code: string; description: string }> {
	const raw = await res.text();
	try {
		const body = raw ? (JSON.parse(raw) as { error?: unknown; error_description?: unknown }) : null;
		return {
			code: typeof body?.error === "string" ? body.error : "",
			description: typeof body?.error_description === "string" ? body.error_description : "",
		};
	} catch {
		return { code: "", description: "" };
	}
}

async function postAccount(
	path: string,
	body: Record<string, string>,
	callerIp: string,
): Promise<void> {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		Accept: "application/json",
	};
	if (callerIp) headers["X-Forwarded-For"] = callerIp;
	const res = await fetch(atriumUrl(path), {
		method: "POST",
		headers,
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(10_000),
	});
	if (res.ok) return;
	const error = await readAtriumError(res);
	throw new PasswordResetHTTPError(res.status, error.code, error.description);
}

/**
 * EnvSync stores the mailbox as the Atrium username (`login_identifier: username`).
 * Sending both fields covers that mode and `login_identifier: email`.
 */
export async function requestAtriumPasswordReset(email: string, callerIp = ""): Promise<void> {
	await postAccount(PASSWORD_FORGOT_PATH, { email, username: email }, callerIp);
}

export async function completeAtriumPasswordReset(
	token: string,
	password: string,
	callerIp = "",
): Promise<void> {
	await postAccount(PASSWORD_RESET_PATH, { token, password }, callerIp);
}
