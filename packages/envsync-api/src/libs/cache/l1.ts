/**
 * Process-local L1 in front of Redis (or the development NodeCache).
 * Keys are the full cache key, which already includes the tenant.
 * API-key and service-token auth records are not stored here. They stay in the
 * shared cache so a revoke on one instance is visible to the others on the next read.
 */

export const L1_MAX_ENTRIES = 5_000;
export const L1_DEFAULT_TTL_SECONDS = 15;
export const L1_SHORT_TTL_SECONDS = 5;
/** Shared-cache TTL when a service-token hash is unknown. API-key misses are not stored. */
export const NEGATIVE_AUTH_TTL_SECONDS = 2;

const CREDENTIAL_KEY = /^es:(?:apikey|servicetoken):hash:/;
/** Auth state is shared-cache only. A process copy would outlive revoke on other instances. */
const SHARED_AUTH_KEY = /^es:(?:apikey:(?:hash|miss)|servicetoken:hash|device-approval:)/;

export type L1Entry = {
	value: string;
	expiresAt: number;
};

export function isCredentialCacheKey(key: string): boolean {
	return CREDENTIAL_KEY.test(key);
}

/** True for auth records that must be read from Redis or the database, never from this process. */
export function isSharedAuthCacheKey(key: string): boolean {
	return SHARED_AUTH_KEY.test(key);
}

/** Cap every L1 entry. Auth records are not inserted; this cap is only a backstop. */
export function l1TtlSeconds(key: string, ttlSeconds: number): number {
	const cap = ttlCapSeconds(key);
	if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) return cap;
	return Math.min(Math.ceil(ttlSeconds), cap);
}

function ttlCapSeconds(key: string): number {
	if (isCredentialCacheKey(key)) {
		return L1_SHORT_TTL_SECONDS;
	}
	return L1_DEFAULT_TTL_SECONDS;
}

export function globToRegExp(pattern: string): RegExp {
	let source = "^";
	for (const char of pattern) {
		if (char === "*") source += ".*";
		else if (char === "?") source += ".";
		else source += char.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
	}
	source += "$";
	return new RegExp(source);
}

export class L1Cache {
	private entries = new Map<string, L1Entry>();

	constructor(
		private maxEntries = L1_MAX_ENTRIES,
		private now: () => number = Date.now,
	) {}

	get(key: string): string | undefined {
		const entry = this.entries.get(key);
		if (!entry) return undefined;
		if (entry.expiresAt <= this.now()) {
			this.entries.delete(key);
			return undefined;
		}
		this.entries.delete(key);
		this.entries.set(key, entry);
		return entry.value;
	}

	peek(key: string): L1Entry | undefined {
		const entry = this.entries.get(key);
		if (!entry || entry.expiresAt <= this.now()) return undefined;
		return entry;
	}

	set(key: string, value: string, ttlSeconds: number): void {
		const ttl = l1TtlSeconds(key, ttlSeconds);
		if (this.entries.has(key)) this.entries.delete(key);
		this.entries.set(key, { value, expiresAt: this.now() + ttl * 1000 });
		while (this.entries.size > this.maxEntries) {
			const oldest = this.entries.keys().next().value;
			if (oldest === undefined) break;
			this.entries.delete(oldest);
		}
	}

	delete(key: string): void {
		this.entries.delete(key);
	}

	deleteMatching(pattern: string): void {
		const regex = globToRegExp(pattern);
		for (const key of this.entries.keys()) {
			if (regex.test(key)) this.entries.delete(key);
		}
	}

	keys(): IterableIterator<string> {
		return this.entries.keys();
	}

	get size(): number {
		return this.entries.size;
	}

	clear(): void {
		this.entries.clear();
	}
}

const shared = new L1Cache();
const inflight = new Set<string>();
const generation = new Map<string, number>();

export const cacheTierHits = { l1: 0, l2: 0 };

export function sharedL1(): L1Cache {
	return shared;
}

export function resetSharedL1ForTests(): void {
	shared.clear();
	inflight.clear();
	generation.clear();
	cacheTierHits.l1 = 0;
	cacheTierHits.l2 = 0;
}

export function recordCacheTierHit(tier: "l1" | "l2"): void {
	cacheTierHits[tier] += 1;
}

export function trackInflight(key: string): void {
	inflight.add(key);
}

export function untrackInflight(key: string): void {
	inflight.delete(key);
	if (!inflight.has(key)) generation.delete(key);
}

export function currentGeneration(key: string): number {
	return generation.get(key) ?? 0;
}

function bumpGeneration(key: string): void {
	generation.set(key, (generation.get(key) ?? 0) + 1);
}

/** Drop the process entry immediately. A loader already in flight must not write it back. */
export function invalidateSharedL1Key(key: string): void {
	shared.delete(key);
	if (inflight.has(key)) bumpGeneration(key);
}

export function invalidateSharedL1Pattern(pattern: string): void {
	shared.deleteMatching(pattern);
	const regex = globToRegExp(pattern);
	for (const key of inflight) {
		if (regex.test(key)) bumpGeneration(key);
	}
}
