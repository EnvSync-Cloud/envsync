import { CacheClient } from "@/libs/cache";
import {
	currentGeneration,
	isCredentialCacheKey,
	NEGATIVE_AUTH_TTL_SECONDS,
	trackInflight,
	untrackInflight,
} from "@/libs/cache/l1";
import { redactCacheKeyForLog } from "@/libs/cache/redact-key";
import { singleflight } from "@/libs/cache/singleflight";
import infoLogs, { LogTypes } from "@/libs/logger";

/**
 * Cache-aside helper: L1, then L2, then one shared loader for concurrent misses.
 * Cache errors never propagate — graceful degradation to the loader.
 * A delete that lands while the loader is running does not write the value back.
 */
export async function cacheAside<T>(key: string, ttl: number, loader: () => Promise<T>): Promise<T> {
	const cached = await readCached<T>(key);
	if (cached.hit) return cached.value;

	return singleflight(key, async () => {
		const again = await readCached<T>(key);
		if (again.hit) return again.value;

		trackInflight(key);
		const generation = currentGeneration(key);
		try {
			const result = await loader();
			if (currentGeneration(key) !== generation || result === undefined) return result;

			const storeTtl = ttlForCacheAsideStore(key, ttl, result);
			try {
				await CacheClient.set(key, JSON.stringify(result), storeTtl);
			} catch (err) {
				infoLogs(
					`Cache write error for key=${redactCacheKeyForLog(key)}: ${err}`,
					LogTypes.ERROR,
					"CACHE:WRITE",
				);
			}
			if (currentGeneration(key) !== generation) {
				try {
					await CacheClient.del(key);
				} catch (err) {
					infoLogs(
						`Cache invalidation error for pattern=${redactCacheKeyForLog(key)}: ${err}`,
						LogTypes.ERROR,
						"CACHE:INVALIDATE",
					);
				}
			}
			return result;
		} finally {
			untrackInflight(key);
		}
	});
}

/** Unknown service-token hashes expire quickly. Other values use the caller's TTL. */
export function ttlForCacheAsideStore(key: string, ttl: number, result: unknown): number {
	if (result === null && isCredentialCacheKey(key)) return NEGATIVE_AUTH_TTL_SECONDS;
	return ttl;
}

async function readCached<T>(key: string): Promise<{ hit: true; value: T } | { hit: false }> {
	try {
		const cached = await CacheClient.get(key);
		if (cached !== null) {
			return { hit: true, value: JSON.parse(cached) as T };
		}
	} catch (err) {
		infoLogs(
			`Cache read error for key=${redactCacheKeyForLog(key)}: ${err}`,
			LogTypes.ERROR,
			"CACHE:READ",
		);
	}
	return { hit: false };
}

/**
 * Invalidate cache entries by exact keys or glob patterns.
 * Patterns containing '*' or '?' are treated as globs.
 * Silently logs errors — never throws.
 */
export async function cacheSetJson(key: string, value: unknown, ttl: number): Promise<void> {
	await CacheClient.set(key, JSON.stringify(value), ttl);
}

export async function cacheGetDel<T>(key: string): Promise<T | null> {
	const raw = await CacheClient.getdel(key);
	if (raw === null) return null;
	return JSON.parse(raw) as T;
}

export async function invalidateCache(...keysOrPatterns: string[]): Promise<void> {
	for (const keyOrPattern of keysOrPatterns) {
		try {
			if (keyOrPattern.includes("*") || keyOrPattern.includes("?")) {
				await CacheClient.delByPattern(keyOrPattern);
			} else {
				await CacheClient.del(keyOrPattern);
			}
		} catch (err) {
			infoLogs(
				`Cache invalidation error for pattern=${redactCacheKeyForLog(keyOrPattern)}: ${err}`,
				LogTypes.ERROR,
				"CACHE:INVALIDATE",
			);
		}
	}
}
