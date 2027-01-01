import { BlockList, isIP } from "node:net";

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
/** Active windows only. Expired rows are removed before a new key is stored. */
export const PASSWORD_RESET_BUCKET_LIMIT = 2048;
const buckets = new Map<string, { count: number; resetAt: number }>();
let bucketOps = 0;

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
	bucketOps = 0;
}

export function passwordResetBucketCountForTests() {
	return buckets.size;
}

function pruneExpiredBuckets(now: number) {
	for (const [key, row] of buckets) {
		if (row.resetAt <= now) buckets.delete(key);
	}
}

/**
 * Fixed window. `false` means the key is already at `max` for this hour.
 * Unknown and known mailboxes share the email key so a 429 does not reveal
 * which addresses exist. A full map of still-active keys fails closed instead
 * of dropping a key that is still counting.
 */
export function allowPasswordReset(key: string, max: number, now = Date.now()): boolean {
	bucketOps += 1;
	const row = buckets.get(key);
	if (!row || row.resetAt <= now || bucketOps % 64 === 0 || buckets.size >= PASSWORD_RESET_BUCKET_LIMIT) {
		pruneExpiredBuckets(now);
	}
	const current = buckets.get(key);
	if (!current || current.resetAt <= now) {
		if (buckets.size >= PASSWORD_RESET_BUCKET_LIMIT) return false;
		buckets.set(key, { count: 1, resetAt: now + HOUR_MS });
		return true;
	}
	if (current.count >= max) return false;
	current.count += 1;
	return true;
}

function canonicalIp(value: string): string {
	let host = value.trim();
	if (!host) return "";
	if (host.startsWith("[")) {
		const end = host.indexOf("]");
		host = end > 1 ? host.slice(1, end) : "";
	} else {
		const colon = host.lastIndexOf(":");
		if (colon > 0 && isIP(host) === 0) {
			const maybeHost = host.slice(0, colon);
			const port = host.slice(colon + 1);
			if (/^\d+$/.test(port) && isIP(maybeHost) !== 0) host = maybeHost;
		}
	}
	if (isIP(host) === 0) return "";
	const mapped = host.toLowerCase().startsWith("::ffff:") ? host.slice("::ffff:".length) : "";
	if (mapped && isIP(mapped) === 4) return mapped;
	return host;
}

function trustedPeers(raw: string | undefined): BlockList {
	const list = new BlockList();
	for (const part of (raw ?? "").split(",")) {
		const value = part.trim();
		if (!value) continue;
		const slash = value.indexOf("/");
		if (slash > 0) {
			const addr = value.slice(0, slash);
			const prefix = Number(value.slice(slash + 1));
			const family = isIP(addr);
			if ((family === 4 || family === 6) && Number.isInteger(prefix)) {
				list.addSubnet(addr, prefix, family === 4 ? "ipv4" : "ipv6");
			}
			continue;
		}
		const family = isIP(value);
		if (family === 4 || family === 6) list.addAddress(value, family === 4 ? "ipv4" : "ipv6");
	}
	return list;
}

function isTrustedPeer(ip: string, trusted: BlockList): boolean {
	const family = isIP(ip);
	if (family !== 4 && family !== 6) return false;
	return trusted.check(ip, family === 4 ? "ipv4" : "ipv6");
}

/**
 * The socket peer is the client unless that peer is a configured trusted proxy.
 * Forwarded headers are ignored otherwise, including when the peer is unknown.
 * Behind a trusted proxy, the rightmost address that is not itself a proxy is
 * the client. `CF-Connecting-IP` is used only when that chain has no client.
 */
export function passwordResetCallerIp(
	headers: { get(name: string): string | null },
	peerAddress = "",
	trustedProxies = config.ENVSYNC_TRUSTED_PROXIES,
): string {
	const peer = canonicalIp(peerAddress);
	const trusted = trustedPeers(trustedProxies);
	if (!peer || !isTrustedPeer(peer, trusted)) return peer;
	const forwarded = headers.get("x-forwarded-for") ?? "";
	const parts = forwarded.split(",");
	for (let i = parts.length - 1; i >= 0; i -= 1) {
		const ip = canonicalIp(parts[i] ?? "");
		if (!ip || isTrustedPeer(ip, trusted)) continue;
		return ip;
	}
	const cf = canonicalIp(headers.get("cf-connecting-ip") ?? "");
	if (cf && !isTrustedPeer(cf, trusted)) return cf;
	return peer;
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
	// Only a resolved address is forwarded. A raw header value is not an address.
	if (isIP(callerIp)) headers["X-Forwarded-For"] = callerIp;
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
