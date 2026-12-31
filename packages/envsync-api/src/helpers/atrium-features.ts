import { config } from "@/utils/env";

/**
 * Atrium #115 advertises `password_code_endpoint` and accepts `DPoP-Bind`.
 * v0.2.0-rc.30 does neither. Its token handler ignores an extra `DPoP-Bind`
 * header and an extra `dpop_jkt` claim, but a client that then swaps IndexedDB
 * keys would sign the next request with a key the token is not bound to.
 * Callers treat a missing or unreachable document as "keep the current key".
 */
const CACHE_MS = 60_000;
const MISS_CACHE_MS = 15_000;

let cache: { value: boolean; until: number } | null = null;
let override: boolean | null = null;

export function setAtriumPasswordCodeSupportForTests(value: boolean | null) {
	override = value;
	cache = null;
}

export function discoveryAllowsDpopRotation(doc: unknown): boolean {
	if (!doc || typeof doc !== "object") return false;
	const endpoint = (doc as { password_code_endpoint?: unknown }).password_code_endpoint;
	return typeof endpoint === "string" && endpoint.length > 0;
}

export async function atriumSupportsPasswordCode(): Promise<boolean> {
	if (override !== null) return override;
	const now = Date.now();
	if (cache && cache.until > now) return cache.value;
	const remember = (value: boolean, ttl: number) => {
		cache = { value, until: now + ttl };
		return value;
	};
	try {
		const base = config.ATRIUM_INTERNAL_URL.replace(/\/$/, "");
		const response = await fetch(`${base}/.well-known/openid-configuration`, {
			headers: { Accept: "application/json" },
			signal: AbortSignal.timeout(2_000),
		});
		if (!response.ok) return remember(false, MISS_CACHE_MS);
		return remember(discoveryAllowsDpopRotation(await response.json()), CACHE_MS);
	} catch {
		return remember(false, MISS_CACHE_MS);
	}
}
