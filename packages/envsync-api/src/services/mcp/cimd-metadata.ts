/**
 * CIMD / OAuth client metadata sanitizers for MCP Agents.
 *
 * EnvSync does not fetch a Client ID Metadata Document. `isCimdClientId`
 * only checks that the client_id string is an HTTPS URL with a path.
 * Display name, logo URI, and client URI are sanitized from token claims or
 * the Atrium management record when present. Nothing here is fetched or
 * verified against a remote document. Display names are truncated to 100
 * characters after control and bidi characters are stripped.
 */

export const CIMD_DISPLAY_NAME_LIMIT = 100;
export const OAUTH_CLIENT_ID_LIMIT = 2048;
export const OAUTH_URI_LIMIT = 2048;

const CONTROL_AND_BIDI =
	/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

const CIMD_REGISTRATION_SOURCES = new Set(["cimd", "client_id_metadata_document"]);

export function stripControlAndBidi(value: string): string {
	return value.replace(CONTROL_AND_BIDI, "");
}

export function sanitizeDisplayName(value: unknown, limit = CIMD_DISPLAY_NAME_LIMIT): string | null {
	if (typeof value !== "string") return null;
	const name = stripControlAndBidi(value).trim();
	if (!name) return null;
	return name.length > limit ? name.slice(0, limit) : name;
}

/**
 * Path segments from the raw client_id string. `new URL` resolves `.` / `..`
 * before we can reject them, so this reads the path as written.
 */
function rawPathSegments(value: string): string[] | null {
	const withoutHash = value.split("#", 1)[0] ?? "";
	const withoutQuery = withoutHash.split("?", 1)[0] ?? "";
	const schemeAt = withoutQuery.indexOf("://");
	if (schemeAt < 0) return null;
	const afterHost = withoutQuery.slice(schemeAt + 3);
	const slash = afterHost.indexOf("/");
	if (slash < 0) return [];
	return afterHost.slice(slash).split("/").filter(segment => segment.length > 0);
}

/**
 * HTTPS Client ID Metadata Document URL. Path must be present and must not
 * contain `.` or `..` segments. Fragments and userinfo are rejected.
 */
export function isCimdClientId(value: string): boolean {
	if (!value || value.length > OAUTH_CLIENT_ID_LIMIT) return false;
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	if (url.protocol !== "https:") return false;
	if (url.username || url.password) return false;
	if (url.hash) return false;
	const segments = rawPathSegments(value);
	if (!segments || segments.length === 0) return false;
	if (segments.some(segment => segment === "." || segment === "..")) return false;
	return true;
}

export function sanitizeOAuthClientId(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const id = stripControlAndBidi(value).trim();
	if (!id || id.length > OAUTH_CLIENT_ID_LIMIT) return null;
	return id;
}

function hostnameOf(url: URL): string {
	return url.hostname.trim().toLowerCase().replace(/\.+$/, "");
}

function parseV4(host: string): number | null {
	const parts = host.split(".");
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

function blockedV4Parsed(parsed: number): boolean {
	const octet1 = parsed >>> 24;
	const octet2 = (parsed >>> 16) & 0xff;
	if (octet1 === 0) return true;
	if (octet1 === 10) return true;
	if (octet1 === 127) return true;
	if (octet1 === 169 && octet2 === 254) return true;
	if (octet1 === 172 && octet2 >= 16 && octet2 <= 31) return true;
	if (octet1 === 192 && octet2 === 168) return true;
	if (octet1 === 100 && octet2 >= 64 && octet2 <= 127) return true;
	if (octet1 >= 224) return true;
	return false;
}

function blockedV4(host: string): boolean {
	const parsed = parseV4(host);
	if (parsed === null) return false;
	return blockedV4Parsed(parsed);
}

/** `::ffff:127.0.0.1` or Bun-canonical `::ffff:7f00:1`. */
function parseMappedV4(compact: string): number | null {
	const prefix = "::ffff:";
	if (!compact.startsWith(prefix)) return null;
	const rest = compact.slice(prefix.length);
	const dotted = parseV4(rest);
	if (dotted !== null) return dotted;
	const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(rest);
	if (!hex) return null;
	const hi = Number.parseInt(hex[1], 16);
	const lo = Number.parseInt(hex[2], 16);
	if (!Number.isFinite(hi) || !Number.isFinite(lo)) return null;
	return ((hi << 16) | lo) >>> 0;
}

function blockedLiteralHost(host: string): boolean {
	if (!host) return true;
	if (host === "localhost" || host.endsWith(".localhost")) return true;
	if (host === "metadata.google.internal") return true;
	if (blockedV4(host)) return true;
	const ipv6 = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
	if (ipv6.includes(":")) {
		const compact = ipv6.toLowerCase();
		if (compact === "::" || compact === "::1" || compact.startsWith("fe80:")) {
			return true;
		}
		if (compact.startsWith("fc") || compact.startsWith("fd")) return true;
		const mapped = parseMappedV4(compact);
		if (mapped !== null && blockedV4Parsed(mapped)) return true;
	}
	return false;
}

function sanitizeHttpsUri(value: unknown, kind: "logo" | "link"): string | null {
	if (typeof value !== "string") return null;
	const raw = stripControlAndBidi(value).trim();
	if (!raw || raw.length > OAUTH_URI_LIMIT) return null;
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return null;
	}
	// Allowlist: only parsed https: URLs. javascript:, data:, vbscript:, http: fail here.
	if (url.protocol !== "https:") return null;
	if (url.username || url.password) return null;
	if (url.hash) return null;
	if (blockedLiteralHost(hostnameOf(url))) return null;
	if (kind === "logo") {
		const path = url.pathname.toLowerCase();
		if (path.endsWith(".svg") || path.includes(".svg/")) return null;
	}
	return url.toString();
}

export function sanitizeLogoUri(value: unknown): string | null {
	return sanitizeHttpsUri(value, "logo");
}

export function sanitizeClientUri(value: unknown): string | null {
	return sanitizeHttpsUri(value, "link");
}

export type OAuthClientMetadata = {
	clientName: string | null;
	logoUri: string | null;
	clientUri: string | null;
};

export function readOAuthClientMetadata(record: Record<string, unknown>): OAuthClientMetadata {
	return {
		clientName: sanitizeDisplayName(record.client_name),
		logoUri: sanitizeLogoUri(record.logo_uri),
		clientUri: sanitizeClientUri(record.client_uri),
	};
}

function readRegistrationSource(record: Record<string, unknown>): string | null {
	for (const key of ["registration_source", "registrationSource", "source"]) {
		const value = record[key];
		if (typeof value === "string" && value.trim()) return value.trim().toLowerCase();
	}
	return null;
}

function registrationIsCimd(source: string | null): boolean | null {
	if (source === null) return null;
	return CIMD_REGISTRATION_SOURCES.has(source);
}

export type AtriumClientDocument = {
	name: string | null;
	logoUri: string | null;
	clientUri: string | null;
	isCimd: boolean | null;
};

/** RFC 7591 `client_name` first, then Atrium management `name`. */
export function readAtriumClientDocument(body: unknown): AtriumClientDocument {
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return { name: null, logoUri: null, clientUri: null, isCimd: null };
	}
	const record = body as Record<string, unknown>;
	const rfc = sanitizeDisplayName(record.client_name);
	const managed = sanitizeDisplayName(record.name);
	const source = readRegistrationSource(record);
	const clientId = typeof record.client_id === "string" ? record.client_id : "";
	return {
		name: rfc ?? managed,
		logoUri: sanitizeLogoUri(record.logo_uri),
		clientUri: sanitizeClientUri(record.client_uri),
		isCimd: registrationIsCimd(source) ?? (clientId && isCimdClientId(clientId) ? true : null),
	};
}

export function displayInitials(name: string): string {
	const cleaned = stripControlAndBidi(name).trim();
	if (!cleaned) return "?";
	const parts = cleaned.split(/\s+/).filter(Boolean);
	const letters = (parts.length >= 2 ? [parts[0]?.[0], parts[1]?.[0]] : [cleaned[0], cleaned[1]])
		.filter((letter): letter is string => Boolean(letter))
		.map(letter => letter.toUpperCase());
	return (letters.join("") || "?").slice(0, 2);
}
