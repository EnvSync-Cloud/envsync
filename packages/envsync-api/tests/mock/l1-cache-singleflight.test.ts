import { beforeEach, describe, expect, test } from "bun:test";

import { cacheAside, invalidateCache } from "@/helpers/cache";
import { CacheClient } from "@/libs/cache";
import {
	cacheTierHits,
	L1_CREDENTIAL_TTL_SECONDS,
	L1_DEFAULT_TTL_SECONDS,
	L1Cache,
	resetSharedL1ForTests,
	sharedL1,
} from "@/libs/cache/l1";
import { resetSingleflightForTests } from "@/libs/cache/singleflight";

beforeEach(() => {
	resetSharedL1ForTests();
	resetSingleflightForTests();
});

describe("L1 LRU", () => {
	test("returns a hit and evicts the least recently used entry", () => {
		let now = 1_000;
		const cache = new L1Cache(2, () => now);
		cache.set("es:org:a:apps", "a", 30);
		cache.set("es:org:b:apps", "b", 30);
		expect(cache.get("es:org:a:apps")).toBe("a");
		cache.set("es:org:c:apps", "c", 30);
		expect(cache.get("es:org:b:apps")).toBeUndefined();
		expect(cache.get("es:org:a:apps")).toBe("a");
		expect(cache.get("es:org:c:apps")).toBe("c");
		now += 30_000;
		expect(cache.get("es:org:a:apps")).toBeUndefined();
	});

	test("caps credential entries shorter than ordinary entries", () => {
		const now = 5_000;
		const cache = new L1Cache(10, () => now);
		cache.set("es:apikey:hash:abc", "auth", 300);
		cache.set("es:servicetoken:hash:abc", "token", 300);
		cache.set("es:org:a", "org", 300);
		expect(cache.peek("es:apikey:hash:abc")?.expiresAt).toBe(now + L1_CREDENTIAL_TTL_SECONDS * 1000);
		expect(cache.peek("es:servicetoken:hash:abc")?.expiresAt).toBe(now + L1_CREDENTIAL_TTL_SECONDS * 1000);
		expect(cache.peek("es:org:a")?.expiresAt).toBe(now + L1_DEFAULT_TTL_SECONDS * 1000);
	});
});

describe("cache aside L1 and singleflight", () => {
	test("serves a second read from L1 and counts the tier", async () => {
		const key = `es:org:${crypto.randomUUID()}:apps`;
		let calls = 0;
		const first = await cacheAside(key, 60, async () => {
			calls += 1;
			return { name: "one" };
		});
		const second = await cacheAside(key, 60, async () => {
			calls += 1;
			return { name: "two" };
		});
		expect(first).toEqual({ name: "one" });
		expect(second).toEqual({ name: "one" });
		expect(calls).toBe(1);
		expect(cacheTierHits.l1).toBeGreaterThan(0);
	});

	test("fills L1 from an L2 hit", async () => {
		const key = `es:org:${crypto.randomUUID()}:apps`;
		await CacheClient.set(key, JSON.stringify({ name: "kept" }), 60);
		sharedL1().delete(key);
		cacheTierHits.l1 = 0;
		cacheTierHits.l2 = 0;
		expect(await CacheClient.get(key)).toBe(JSON.stringify({ name: "kept" }));
		expect(cacheTierHits.l2).toBe(1);
		expect(await CacheClient.get(key)).toBe(JSON.stringify({ name: "kept" }));
		expect(cacheTierHits.l1).toBe(1);
	});

	test("runs the loader once for concurrent misses", async () => {
		const key = `es:org:${crypto.randomUUID()}:apps`;
		let calls = 0;
		const pending = Array.from({ length: 8 }, () =>
			cacheAside(key, 60, async () => {
				calls += 1;
				await Bun.sleep(40);
				return { calls };
			}),
		);
		const results = await Promise.all(pending);
		expect(calls).toBe(1);
		expect(results).toEqual(Array.from({ length: 8 }, () => ({ calls: 1 })));
	});

	test("drops L1 and L2 together on delete and on a tenant pattern", async () => {
		const orgA = crypto.randomUUID();
		const orgB = crypto.randomUUID();
		const keyA = `es:org:${orgA}:apps`;
		const keyB = `es:org:${orgB}:apps`;
		await CacheClient.set(keyA, JSON.stringify(["a"]), 60);
		await CacheClient.set(keyB, JSON.stringify(["b"]), 60);
		await invalidateCache(`es:org:${orgA}:*`);
		expect(await CacheClient.get(keyA)).toBeNull();
		expect(sharedL1().peek(keyA)).toBeUndefined();
		expect(JSON.parse((await CacheClient.get(keyB)) ?? "null")).toEqual(["b"]);

		await invalidateCache(keyB);
		expect(await CacheClient.get(keyB)).toBeNull();
		expect(sharedL1().peek(keyB)).toBeUndefined();
	});

	test("does not write back a value invalidated while the loader is in flight", async () => {
		const key = `es:org:${crypto.randomUUID()}:role`;
		let release: () => void = () => undefined;
		const gate = new Promise<void>(resolve => {
			release = resolve;
		});
		let started: () => void = () => undefined;
		const startedGate = new Promise<void>(resolve => {
			started = resolve;
		});
		const flight = cacheAside(key, 60, async () => {
			started();
			await gate;
			return { stale: true };
		});
		await startedGate;
		await invalidateCache(key);
		release();
		await flight;
		expect(await CacheClient.get(key)).toBeNull();
		expect(sharedL1().peek(key)).toBeUndefined();
	});

	test("caches an auth miss for a couple of seconds, not the caller ttl", async () => {
		const key = `es:servicetoken:hash:${crypto.randomUUID()}`;
		let calls = 0;
		expect(await cacheAside<null>(key, 300, async () => {
			calls += 1;
			return null;
		})).toBeNull();
		expect(await cacheAside<null>(key, 300, async () => {
			calls += 1;
			return null;
		})).toBeNull();
		expect(calls).toBe(1);
		const expiresIn = (sharedL1().peek(key)?.expiresAt ?? 0) - Date.now();
		expect(expiresIn).toBeGreaterThan(500);
		expect(expiresIn).toBeLessThanOrEqual(2_000);
	});

	test("keeps the shared L1 credential cap at five seconds", async () => {
		const key = `es:apikey:hash:${"ab".repeat(32)}`;
		const orgKey = `es:org:${crypto.randomUUID()}`;
		await CacheClient.set(key, "{\"is_active\":false}", 300);
		await CacheClient.set(orgKey, "org", 300);
		const credentialTtl = (sharedL1().peek(key)?.expiresAt ?? 0) - Date.now();
		const orgTtl = (sharedL1().peek(orgKey)?.expiresAt ?? 0) - Date.now();
		expect(credentialTtl).toBeGreaterThan(4_000);
		expect(credentialTtl).toBeLessThanOrEqual(5_000);
		expect(orgTtl).toBeGreaterThan(14_000);
		expect(orgTtl).toBeLessThanOrEqual(15_000);
	});
});
