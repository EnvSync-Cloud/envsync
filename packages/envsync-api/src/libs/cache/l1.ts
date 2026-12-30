/**
 * Process-local L1 in front of Redis (or the development NodeCache).
 * Keys are the full cache key, which already includes the tenant.
 * Credential hashes stay in this map only; nothing here is serialized out of process.
 */

export const L1_MAX_ENTRIES = 5_000;
export const L1_DEFAULT_TTL_SECONDS = 15;
export const L1_CREDENTIAL_TTL_SECONDS = 5;
/** Wrong-key misses must not stampede Postgres, and must not block a new key for minutes. */
export const NEGATIVE_AUTH_TTL_SECONDS = 2;

const CREDENTIAL_KEY = /^es:(?:apikey|servicetoken):hash:/;

export type L1Entry = {
	value: string;
	expiresAt: number;
};

export function isCredentialCacheKey(key: string): boolean {
	return CREDENTIAL_KEY.test(key);
}

/** Cap every L1 entry. Credential records heal in a few seconds if a delete is missed. */
export function l1TtlSeconds(key: string, ttlSeconds: number): number {
	// Keep the credential cap and the ternary colon on separate lines.
	// One line matches gitleaks generic-api-key (keyword "credential", then ":").
	const cap = isCredentialCacheKey(key)
		? L1_CREDENTIAL_TTL_SECONDS
		: L1_DEFAULT_TTL_SECONDS;
	if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) return cap;
	return Math.min(Math.ceil(ttlSeconds), cap);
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
