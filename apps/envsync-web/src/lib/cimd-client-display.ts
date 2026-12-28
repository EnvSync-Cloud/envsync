export const CIMD_DISPLAY_NAME_LIMIT = 100;
const OAUTH_URI_LIMIT = 2048;

const CONTROL_AND_BIDI =
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

export function stripControlAndBidi(value: string): string {
  return value.replace(CONTROL_AND_BIDI, "");
}

export function sanitizeDisplayName(value: unknown, limit = CIMD_DISPLAY_NAME_LIMIT): string {
  if (typeof value !== "string") return "";
  const name = stripControlAndBidi(value).trim();
  if (!name) return "";
  return name.length > limit ? name.slice(0, limit) : name;
}

function rawPathSegments(value: string): string[] | null {
  const withoutHash = value.split("#", 1)[0] ?? "";
  const withoutQuery = withoutHash.split("?", 1)[0] ?? "";
  const schemeAt = withoutQuery.indexOf("://");
  if (schemeAt < 0) return null;
  const afterHost = withoutQuery.slice(schemeAt + 3);
  const slash = afterHost.indexOf("/");
  if (slash < 0) return [];
  return afterHost.slice(slash).split("/").filter((segment) => segment.length > 0);
}

export function isCimdClientId(value: string): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    if (url.username || url.password) return false;
    if (url.hash) return false;
    const segments = rawPathSegments(value);
    if (!segments || segments.length === 0) return false;
    if (segments.some((segment) => segment === "." || segment === "..")) return false;
    return true;
  } catch {
    return false;
  }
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
  if (octet1 === 0 || octet1 === 10 || octet1 === 127) return true;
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
    if (compact === "::" || compact === "::1" || compact.startsWith("fe80:")) return true;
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
  try {
    const url = new URL(raw);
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
  } catch {
    return null;
  }
}

export function sanitizeLogoUri(value: unknown): string | null {
  return sanitizeHttpsUri(value, "logo");
}

export function sanitizeClientUri(value: unknown): string | null {
  return sanitizeHttpsUri(value, "link");
}

export function displayInitials(name: string): string {
  const cleaned = stripControlAndBidi(name).trim();
  if (!cleaned) return "?";
  const parts = cleaned.split(/\s+/).filter(Boolean);
  const letters = (parts.length >= 2 ? [parts[0]?.[0], parts[1]?.[0]] : [cleaned[0], cleaned[1]])
    .filter((letter): letter is string => Boolean(letter))
    .map((letter) => letter.toUpperCase());
  return (letters.join("") || "?").slice(0, 2);
}
