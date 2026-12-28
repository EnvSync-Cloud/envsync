/**
 * SSRF guard for user-supplied provider URLs (OAuth authorize and token URLs).
 *
 * A provider URL must be https and must not resolve to loopback, private,
 * link-local or cloud-metadata addresses. The check runs when the URL is
 * stored and again before every outbound request. The request connects to an
 * address from that same lookup: Bun's fetch has no undici dispatcher, so the
 * URL host is rewritten to the checked address while the Host header and TLS
 * server name stay on the original hostname. A second lookup cannot move the
 * socket onto a private address. Any redirect is a failure: the client is
 * called with `redirect: "manual"` and a 3xx is not followed, so a token
 * request body is never sent to another URL.
 */

import { lookup } from "node:dns/promises";

import { ForbiddenError, ValidationError } from "@/libs/errors";

export type ProviderHostResolver = (hostname: string) => Promise<string[]>;

let resolveHost: ProviderHostResolver = async (hostname) =>
	(await lookup(hostname, { all: true })).map((entry) => entry.address);

/** Tests substitute the resolver so DNS answers are deterministic. */
export function setProviderHostResolverForTests(next: ProviderHostResolver | null) {
	resolveHost = next ?? (async (hostname) =>
		(await lookup(hostname, { all: true })).map((entry) => entry.address));
}

type Range = { base: number; bits: number };

const BLOCKED_V4: Range[] = [
	{ base: 0x00000000, bits: 8 }, // 0.0.0.0/8 "this network"
	{ base: 0x0a000000, bits: 8 }, // 10.0.0.0/8 private
	{ base: 0x64400000, bits: 10 }, // 100.64.0.0/10 carrier-grade NAT
	{ base: 0x7f000000, bits: 8 }, // 127.0.0.0/8 loopback
	{ base: 0xa9fe0000, bits: 16 }, // 169.254.0.0/16 link-local (cloud metadata)
	{ base: 0xac100000, bits: 12 }, // 172.16.0.0/12 private
	{ base: 0xc0000000, bits: 24 }, // 192.0.0.0/24 IETF protocol assignments
	{ base: 0xc0a80000, bits: 16 }, // 192.168.0.0/16 private
	{ base: 0xc6120000, bits: 15 }, // 198.18.0.0/15 benchmarking
	{ base: 0xe0000000, bits: 4 }, // 224.0.0.0/4 multicast
	{ base: 0xf0000000, bits: 4 }, // 240.0.0.0/4 reserved (+ broadcast)
];

function parseV4(value: string): number | null {
	const parts = value.split(".");
	if (parts.length !== 4) return null;
	let out = 0;
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return null;
		const octet = Number(part);
		if (octet > 255) return null;
		out = (out << 8) | octet;
	}
	return out >>> 0;
}

function blockedV4(value: string): boolean {
	const parsed = parseV4(value);
	if (parsed === null) return true; // unparseable fails closed
	return blockedV4Number(parsed);
}

/**
 * Expand an IPv6 literal to eight 16-bit groups.
 * Accepts `::` compression and a dotted IPv4 tail (`::ffff:127.0.0.1`).
 * Returns null when the text is not an IPv6 address.
 */
function parseIPv6(raw: string): number[] | null {
	let ip = raw.trim().toLowerCase();
	if (ip.startsWith("[")) {
		if (!ip.endsWith("]")) return null;
		ip = ip.slice(1, -1);
	}
	if (!ip || ip.includes("%")) return null;

	if (ip.includes(".")) {
		const lastColon = ip.lastIndexOf(":");
		const tail = lastColon === -1 ? ip : ip.slice(lastColon + 1);
		const v4 = parseV4(tail);
		if (v4 === null || lastColon === -1) return null;
		const hi = (v4 >>> 16).toString(16);
		const lo = (v4 & 0xffff).toString(16);
		ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
	}

	if (!/^[0-9a-f:]+$/.test(ip) || !ip.includes(":") || ip.includes(":::")) return null;
	const halves = ip.split("::");
	if (halves.length > 2) return null;

	const parseSide = (side: string): number[] | null => {
		if (side === "") return [];
		const parts = side.split(":");
		const groups: number[] = [];
		for (const part of parts) {
			if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
			groups.push(parseInt(part, 16));
		}
		return groups;
	};

	if (halves.length === 1) {
		const groups = parseSide(ip);
		if (!groups || groups.length !== 8) return null;
		return groups;
	}
	const left = parseSide(halves[0] ?? "");
	const right = parseSide(halves[1] ?? "");
	if (!left || !right) return null;
	const missing = 8 - left.length - right.length;
	if (missing < 1) return null;
	return [...left, ...Array<number>(missing).fill(0), ...right];
}

function embeddedV4(groups: number[]): number | null {
	const zero = (from: number, to: number) => {
		for (let i = from; i < to; i++) if (groups[i] !== 0) return false;
		return true;
	};
	const pack = (hi: number, lo: number) => ((hi << 16) | lo) >>> 0;
	// IPv4-mapped ::ffff:0:0/96
	if (zero(0, 5) && groups[5] === 0xffff) return pack(groups[6] ?? 0, groups[7] ?? 0);
	// IPv4-compatible ::/96, including :: and ::1
	if (zero(0, 6)) return pack(groups[6] ?? 0, groups[7] ?? 0);
	// NAT64 well-known prefix 64:ff9b::/96
	if (groups[0] === 0x64 && groups[1] === 0xff9b && zero(2, 6)) return pack(groups[6] ?? 0, groups[7] ?? 0);
	// 6to4 2002::/16 — the IPv4 address is the next 32 bits
	if (groups[0] === 0x2002) return pack(groups[1] ?? 0, groups[2] ?? 0);
	return null;
}

function blockedV4Number(parsed: number): boolean {
	return BLOCKED_V4.some(({ base, bits }) => {
		const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
		return (parsed & mask) === (base & mask);
	});
}

function blockedV6(value: string): boolean {
	const groups = parseIPv6(value);
	if (!groups) return true; // unparseable fails closed
	const embedded = embeddedV4(groups);
	if (embedded !== null) return blockedV4Number(embedded);
	const first = (groups[0] ?? 0) >>> 8;
	if (first === 0xfc || first === 0xfd) return true; // fc00::/7 unique local
	if (first === 0xfe) return true; // fe80::/10 link-local, fec0::/10 site-local
	if (first === 0xff) return true; // ff00::/8 multicast
	return false;
}

export function isBlockedAddress(address: string): boolean {
	const value = address.trim().toLowerCase().replace(/^\[|\]$/g, "");
	if (!value) return true;
	if (value.includes(":")) return blockedV6(value);
	return blockedV4(value);
}

function isBlockedHostname(hostname: string): boolean {
	const host = hostname.trim().toLowerCase().replace(/\.$/, "");
	if (!host) return true;
	if (host === "localhost" || host.endsWith(".localhost")) return true;
	if (host.endsWith(".local") || host.endsWith(".internal")) return true;
	return false;
}

function blocked(field: string) {
	return new ForbiddenError(`The ${field} is not allowed.`, "ACCESS_URL_BLOCKED");
}

type VettedUrl = { url: URL; address: string; hostname: string };

/** Bun fetch accepts this. Undici's `dispatcher` is ignored by Bun, so it is not used. */
export type ProviderFetchInit = RequestInit & {
	tls?: { serverName?: string };
};

function sameAddress(left: string, right: string): boolean {
	const a = left.trim().toLowerCase().replace(/^\[|\]$/g, "");
	const b = right.trim().toLowerCase().replace(/^\[|\]$/g, "");
	if (a === b) return true;
	const leftGroups = parseIPv6(a);
	const rightGroups = parseIPv6(b);
	if (!leftGroups || !rightGroups) return false;
	return leftGroups.every((part, index) => part === rightGroups[index]);
}

/**
 * Rewrite the URL host to `address` so the HTTP client connects there without
 * another DNS lookup. Fails closed if the URL parser will not keep that address.
 */
function pinnedRequestUrl(url: URL, address: string, field: string): string {
	const next = new URL(url.toString());
	const bare = address.trim().replace(/^\[|\]$/g, "");
	next.hostname = bare.includes(":") ? `[${bare}]` : bare;
	const got = next.hostname.replace(/^\[|\]$/g, "");
	if (!sameAddress(got, bare)) throw blocked(field);
	return next.toString();
}

/**
 * Throws `ACCESS_URL_BLOCKED` unless `raw` is an https URL that resolves only
 * to public addresses. Fails closed when the host cannot be resolved.
 * Hostnames are resolved once; the returned address is safe to connect to.
 */
async function vetProviderUrl(raw: string, field: string): Promise<VettedUrl> {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw blocked(field);
	}
	if (url.protocol !== "https:") throw blocked(field);
	if (url.username || url.password) throw blocked(field);
	const hostname = url.hostname.replace(/^\[|\]$/g, "");
	if (!hostname) throw blocked(field);
	const literal = hostname.includes(":") || parseV4(hostname) !== null ? hostname : null;
	if (literal) {
		if (isBlockedAddress(literal)) throw blocked(field);
		return { url, address: literal, hostname };
	}
	if (isBlockedHostname(hostname)) throw blocked(field);
	let addresses: string[] = [];
	try {
		addresses = await resolveHost(hostname);
	} catch {
		addresses = [];
	}
	if (addresses.length === 0) throw blocked(field);
	if (addresses.some((address) => isBlockedAddress(address))) throw blocked(field);
	const address = addresses[0];
	if (!address) throw blocked(field);
	return { url, address, hostname };
}

export async function assertSafeProviderUrl(raw: string, field = "provider URL"): Promise<URL> {
	return (await vetProviderUrl(raw, field)).url;
}

/**
 * MCP connector URLs are provider URLs plus a fragment ban. Credentials in
 * the URL and private destinations still fail closed through vetProviderUrl.
 */
export async function assertSafeMcpUrl(raw: string, field = "mcp_url"): Promise<URL> {
	if (typeof raw !== "string" || !raw.trim()) {
		throw new ValidationError("An MCP URL is required.", "ACCESS_MCP_URL_INVALID");
	}
	let parsed: URL;
	try {
		parsed = new URL(raw);
	} catch {
		throw new ValidationError("The MCP URL is not valid.", "ACCESS_MCP_URL_INVALID");
	}
	if (parsed.hash) {
		throw new ValidationError("The MCP URL must not include a fragment.", "ACCESS_MCP_URL_INVALID");
	}
	return assertSafeProviderUrl(raw, field);
}

async function fetchPinned(
	fetchImpl: (url: string, init: ProviderFetchInit) => Promise<Response>,
	vetted: VettedUrl,
	init: RequestInit,
	field: string,
): Promise<Response> {
	const headers = new Headers(init.headers ?? undefined);
	headers.set("host", vetted.url.host);
	return fetchImpl(pinnedRequestUrl(vetted.url, vetted.address, field), {
		...init,
		headers,
		redirect: "manual",
		tls: { serverName: vetted.hostname },
	});
}

function oauthRedirectFailed() {
	return new ValidationError("The provider did not return a token.", "ACCESS_OAUTH_FAILED");
}

/**
 * POST to a provider. The socket uses the address vetting just returned.
 * A 3xx is never followed. A redirect to a blocked address is
 * `ACCESS_URL_BLOCKED`; any other redirect is `ACCESS_OAUTH_FAILED`.
 */
export async function safeProviderFetch(
	fetchImpl: (url: string, init: ProviderFetchInit) => Promise<Response>,
	rawUrl: string,
	init: RequestInit,
	field = "provider URL",
): Promise<Response> {
	const vetted = await vetProviderUrl(rawUrl, field);
	const response = await fetchPinned(fetchImpl, vetted, init, field);
	if (response.status < 300 || response.status >= 400) return response;
	const location = response.headers.get("location");
	if (location) {
		let next = "";
		try {
			next = new URL(location, vetted.url).toString();
		} catch {
			throw blocked(field);
		}
		// Reject a blocked target without connecting to it. A safe target is still not followed.
		await assertSafeProviderUrl(next, field);
	}
	throw oauthRedirectFailed();
}

/**
 * POST to a host an admin allowlisted with Atrium step-up (self-hosted models
 * on private networks). Private and loopback addresses are permitted by that
 * policy, but the connection still uses the address this lookup just returned,
 * exactly like {@link safeProviderFetch}: a second lookup cannot move the
 * socket. A 3xx is never followed here; the caller must fail closed on it.
 */
export async function pinnedProviderFetch(
	fetchImpl: (url: string, init: ProviderFetchInit) => Promise<Response>,
	rawUrl: string,
	init: RequestInit,
	field = "base URL",
): Promise<Response> {
	let url: URL;
	try {
		url = new URL(rawUrl);
	} catch {
		throw blocked(field);
	}
	if (url.protocol !== "https:") throw blocked(field);
	if (url.username || url.password) throw blocked(field);
	const hostname = url.hostname.replace(/^\[|\]$/g, "");
	if (!hostname) throw blocked(field);
	let address: string;
	if (hostname.includes(":") || parseV4(hostname) !== null) {
		address = hostname;
	} else {
		let addresses: string[] = [];
		try {
			addresses = await resolveHost(hostname);
		} catch {
			addresses = [];
		}
		// Fail closed when the allowlisted host cannot be resolved to a checked address.
		if (addresses.length === 0) throw blocked(field);
		const first = addresses[0];
		if (!first) throw blocked(field);
		address = first;
	}
	const vetted: VettedUrl = { url, address, hostname };
	return fetchPinned(fetchImpl, vetted, init, field);
}
