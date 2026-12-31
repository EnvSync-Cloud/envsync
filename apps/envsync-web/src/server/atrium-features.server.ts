import "@tanstack/react-start/server-only";

import { serverEnv } from "./env.server";

/**
 * Atrium #115 adds `password_code_endpoint` and DPoP refresh rotation together.
 * v0.2.0-rc.30's discovery document has no such field. A miss, a non-JSON body,
 * or a network error keeps silent refresh on the current IndexedDB key.
 */
const CACHE_MS = 60_000;
const MISS_CACHE_MS = 15_000;

let cache: { value: boolean; until: number } | null = null;
let override: boolean | null = null;

export function useDpopRotationForTests(value: boolean | null) {
  override = value;
  cache = null;
}

export function discoveryAllowsDpopRotation(doc: unknown): boolean {
  if (!doc || typeof doc !== "object") return false;
  const endpoint = (doc as { password_code_endpoint?: unknown }).password_code_endpoint;
  return typeof endpoint === "string" && endpoint.length > 0;
}

export async function atriumSupportsDpopRotation(): Promise<boolean> {
  if (override !== null) return override;
  const now = Date.now();
  if (cache && cache.until > now) return cache.value;
  const remember = (value: boolean, ttl: number) => {
    cache = { value, until: now + ttl };
    return value;
  };
  try {
    const response = await fetch(`${serverEnv().authUrl}/.well-known/openid-configuration`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) return remember(false, MISS_CACHE_MS);
    return remember(discoveryAllowsDpopRotation(await response.json()), CACHE_MS);
  } catch {
    return remember(false, MISS_CACHE_MS);
  }
}
