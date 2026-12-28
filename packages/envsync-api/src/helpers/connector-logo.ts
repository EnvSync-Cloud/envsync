import { ValidationError } from "@/libs/errors";

export const CONNECTOR_LOGO_MAX_LENGTH = 500;
export const BUNDLED_CONNECTOR_LOGO = /^\/logos\/connectors\/[a-z0-9-]+\.svg$/;

const BLOCKED_SCHEMES = new Set([
	"javascript:",
	"data:",
	"blob:",
	"file:",
	"vbscript:",
	"http:",
]);

function logoInvalid(message = "Logo URL is not valid."): never {
	throw new ValidationError(message, "ACCESS_INTEGRATION_INVALID");
}

function fullyDecode(raw: string) {
	let current = raw;
	for (let i = 0; i < 4; i++) {
		try {
			const next = decodeURIComponent(current);
			if (next === current) return current;
			current = next;
		} catch {
			return current;
		}
	}
	return current;
}

function hasControlOrWhitespace(value: string) {
	return /[\s\u0000-\u001f\u007f\\]/.test(value);
}

/**
 * Strict logo URL for catalog presets and custom connectors.
 * Empty string clears a custom logo. Bundled paths and https URLs only.
 */
export function parseConnectorLogoUrl(value: unknown): string | null {
	if (value === undefined || value === null) return null;
	if (typeof value !== "string") logoInvalid();
	const trimmed = value.trim();
	if (!trimmed) return null;
	if (trimmed.length > CONNECTOR_LOGO_MAX_LENGTH) logoInvalid("Logo URL is too long.");
	if (hasControlOrWhitespace(trimmed)) logoInvalid();

	const decoded = fullyDecode(trimmed);
	if (hasControlOrWhitespace(decoded) || decoded.length > CONNECTOR_LOGO_MAX_LENGTH) logoInvalid();

	const lowered = decoded.toLowerCase();
	if (trimmed.startsWith("//") || lowered.startsWith("//")) logoInvalid();
	for (const scheme of BLOCKED_SCHEMES) {
		if (trimmed.toLowerCase().startsWith(scheme) || lowered.startsWith(scheme)) logoInvalid();
	}

	if (BUNDLED_CONNECTOR_LOGO.test(trimmed)) return trimmed;

	let url: URL;
	try {
		url = new URL(trimmed);
	} catch {
		logoInvalid();
	}
	if (url.protocol !== "https:") logoInvalid();
	if (url.username || url.password) logoInvalid();
	if (trimmed.length > CONNECTOR_LOGO_MAX_LENGTH) logoInvalid();
	return trimmed;
}
