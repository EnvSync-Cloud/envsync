export const CONNECTOR_LOGO_MAX_LENGTH = 500;
export const BUNDLED_CONNECTOR_LOGO = /^\/logos\/connectors\/[a-z0-9-]+\.svg$/;

const BLOCKED_SCHEMES = [
  "javascript:",
  "data:",
  "blob:",
  "file:",
  "vbscript:",
  "http:",
] as const;

export type ParseConnectorLogoResult =
  | { ok: true; value: string | null; message?: undefined }
  | { ok: false; value?: undefined; message: string };

export function connectorLogoParseError(parsed: ParseConnectorLogoResult): string | null {
  return parsed.message ?? null;
}

function fullyDecode(raw: string) {
  let current = raw;
  for (let i = 0; i < 4; i++) {
    try {
      const next = decodeURIComponent(current.replace(/\+/g, " "));
      if (next === current) return current;
      current = next;
    } catch {
      return current;
    }
  }
  return current;
}

function hasControlOrWhitespace(value: string) {
  // Reject whitespace, C0 controls, DEL, and backslashes.
  // eslint-disable-next-line no-control-regex -- same rule as the API logo parser
  return /[\s\u0000-\u001f\u007f\\]/.test(value);
}

/** Client-side mirror of the API logo_url rules. Empty string clears. */
export function parseConnectorLogoUrlInput(value: string): ParseConnectorLogoResult {
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > CONNECTOR_LOGO_MAX_LENGTH) {
    return { ok: false, message: "Logo URL is too long." };
  }
  if (hasControlOrWhitespace(trimmed)) {
    return { ok: false, message: "Logo URL is not valid." };
  }
  const decoded = fullyDecode(trimmed);
  if (hasControlOrWhitespace(decoded) || decoded.length > CONNECTOR_LOGO_MAX_LENGTH) {
    return { ok: false, message: "Logo URL is not valid." };
  }
  const lowered = decoded.toLowerCase();
  if (lowered.startsWith("//")) return { ok: false, message: "Logo URL is not valid." };
  for (const scheme of BLOCKED_SCHEMES) {
    if (lowered.startsWith(scheme)) return { ok: false, message: "Logo URL is not valid." };
  }
  if (BUNDLED_CONNECTOR_LOGO.test(decoded)) return { ok: true, value: decoded };
  let url: URL;
  try {
    url = new URL(decoded);
  } catch {
    return { ok: false, message: "Logo URL is not valid." };
  }
  if (url.protocol !== "https:") return { ok: false, message: "Logo URL is not valid." };
  if (url.username || url.password) return { ok: false, message: "Logo URL is not valid." };
  if (url.href.length > CONNECTOR_LOGO_MAX_LENGTH) {
    return { ok: false, message: "Logo URL is too long." };
  }
  return { ok: true, value: url.toString() };
}

const MONOGRAM_COLORS = [
  "#334155",
  "#1e3a5f",
  "#14532d",
  "#713f12",
  "#701a75",
  "#7c2d12",
  "#1e3a8a",
  "#115e59",
];

export function connectorMonogramLetters(name: string): string {
  const words = name
    .trim()
    .split(/[\s/_-]+|(?<=[a-z])(?=[A-Z])/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] ?? ""}${words[1][0] ?? ""}`.toUpperCase() || "?";
  }
  const compact = (words[0] ?? "").replace(/[^A-Za-z0-9]/g, "");
  if (compact.length >= 2) return compact.slice(0, 2).toUpperCase();
  if (compact.length === 1) return compact.toUpperCase();
  return "?";
}

export function connectorMonogramColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return MONOGRAM_COLORS[Math.abs(hash) % MONOGRAM_COLORS.length];
}

export function connectorLogoMode(
  logoUrl: string | null | undefined,
  imageFailed: boolean,
): "image" | "monogram" {
  return logoUrl && !imageFailed ? "image" : "monogram";
}
