import { beforeEach, describe, expect, test } from "bun:test";

import { cacheAside, invalidateCache, ttlForCacheAsideStore } from "@/helpers/cache";
import { CacheClient } from "@/libs/cache";
import { redactCacheKeyForLog } from "@/libs/cache/redact-key";
import {
	cacheTierHits,
	L1_SHORT_TTL_SECONDS,
	L1_DEFAULT_TTL_SECONDS,
	NEGATIVE_AUTH_TTL_SECONDS,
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
		expect(cache.peek("es:apikey:hash:abc")?.expiresAt).toBe(now + L1_SHORT_TTL_SECONDS * 1000);
		expect(cache.peek("es:servicetoken:hash:abc")?.expiresAt).toBe(now + L1_SHORT_TTL_SECONDS * 1000);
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

	test("caches a service-token miss in the shared cache, not in the process cache", async () => {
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
		expect(sharedL1().peek(key)).toBeUndefined();
		expect(ttlForCacheAsideStore(key, 300, null)).toBe(NEGATIVE_AUTH_TTL_SECONDS);
		expect(ttlForCacheAsideStore(key, 300, { ok: true })).toBe(300);
	});

	test("does not serve API key auth from the process cache", async () => {
		const key = `es:apikey:hash:${"ab".repeat(32)}`;
		const orgKey = `es:org:${crypto.randomUUID()}`;
		await CacheClient.set(key, "{\"is_active\":false}", 300);
		await CacheClient.set(orgKey, "org", 300);
		expect(sharedL1().peek(key)).toBeUndefined();
		const orgTtl = (sharedL1().peek(orgKey)?.expiresAt ?? 0) - Date.now();
		expect(orgTtl).toBeGreaterThan(14_000);
		expect(orgTtl).toBeLessThanOrEqual(15_000);

		sharedL1().set(key, "{\"is_active\":true}", 30);
		expect(await CacheClient.get(key)).toBe("{\"is_active\":false}");
		expect(sharedL1().peek(key)).toBeUndefined();

		await CacheClient.del(key);
		sharedL1().set(key, "{\"is_active\":true}", 30);
		expect(await CacheClient.get(key)).toBeNull();
		expect(sharedL1().peek(key)).toBeUndefined();
	});

	test("redacts org ids and credential digests in cache logs", () => {
		const orgId = "6b3f0c2a-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
		const digest = "ab".repeat(32);
		expect(redactCacheKeyForLog(`es:org:${orgId}:apps`)).toBe("es:org:[id]:apps");
		expect(redactCacheKeyForLog(`es:user:${orgId}:apikeys`)).toBe("es:user:[id]:apikeys");
		expect(redactCacheKeyForLog(`es:apikey:hash:${digest}`)).toBe("es:apikey:hash:[hash]");
		expect(redactCacheKeyForLog(`es:apikey:miss:${digest}`)).toBe("es:apikey:miss:[hash]");
		expect(redactCacheKeyForLog(`es:org:${orgId}:user:${orgId}:system_member_cert`)).toBe(
			"es:org:[id]:user:[id]:system_member_cert",
		);
	});
});
