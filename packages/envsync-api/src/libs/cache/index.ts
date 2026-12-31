import NodeCache from "node-cache";
import { SpanKind } from "@opentelemetry/api";
import * as redis from "redis";

import {
	invalidateSharedL1Key,
	invalidateSharedL1Pattern,
	isSharedAuthCacheKey,
	l1TtlSeconds,
	recordCacheTierHit,
	sharedL1,
} from "@/libs/cache/l1";
import { redactCacheKeyForLog } from "@/libs/cache/redact-key";
import infoLogs, { debugLogs, LogTypes } from "@/libs/logger";
import { withSpan } from "@/libs/telemetry";
import { cacheOperations } from "@/libs/telemetry/metrics";
import { config } from "@/utils/env";

type CacheEnvironment = "development" | "production";

/** A reconnecting client stays open. Only a closed client should be dropped. */
export function shouldDropRedisClient(client: { isReady: boolean; isOpen: boolean }) {
	return !client.isReady && !client.isOpen;
}

function safeCacheMessage(err: unknown) {
	const message = err instanceof Error ? err.message : "connection failed";
	return message.replace(/\/\/[^@\s]+@/g, "//");
}

/**
 * CacheClient class to handle the caching
 */
export class CacheClient {
	private static _clientMode: CacheEnvironment;
	private static _redisClient: redis.RedisClientType | undefined;
	private static _redisConnect: Promise<void> | undefined;
	private static _nodeClient: NodeCache;

	private static ensureNodeClient() {
		if (!this._nodeClient) {
			this._nodeClient = new NodeCache();
		}
	}

	private static ensureRedisClient() {
		if (this._redisClient) return;

		const client = redis.createClient({
			url: config.REDIS_URL ?? "",
			name: "ec-cache",
			socket: {
				connectTimeout: 5_000,
				reconnectStrategy: (retries: number) => {
					if (retries >= 2) {
						queueMicrotask(() => {
							if (this._redisClient === client) this.resetRedisClient();
						});
						return new Error("Redis reconnect retries exhausted");
					}
					return Math.min(100 * 2 ** retries, 1_000);
				},
			},
		});
		client.on("error", (err: Error) => {
			infoLogs(`Redis client error: ${safeCacheMessage(err)}`, LogTypes.ERROR, "CACHE");
		});
		this._redisClient = client;
	}

	/** Drop a hung or failed production client so the next ping opens a new connection. */
	static dropRedisClient() {
		this.resetRedisClient();
	}

	private static resetRedisClient() {
		const client = this._redisClient;
		this._redisClient = undefined;
		this._redisConnect = undefined;
		if (!client) return;
		try {
			client.destroy();
		} catch {
			// The failed client is being dropped.
		}
	}

	private static async connectRedis() {
		this.ensureRedisClient();
		const client = this._redisClient;
		if (!client) {
			throw new Error("Redis client is not configured");
		}
		if (client.isReady || client.isOpen) return;
		if (!this._redisConnect) {
			this._redisConnect = client.connect().then(() => undefined).catch((err: unknown) => {
				infoLogs(`Redis connection failed: ${safeCacheMessage(err)}`, LogTypes.ERROR, "CACHE:INIT");
				if (this._redisClient === client) this.resetRedisClient();
				throw err instanceof Error ? err : new Error("Redis connection failed");
			});
		}
		await this._redisConnect;
		if (this._redisClient !== client || shouldDropRedisClient(client)) {
			if (this._redisClient === client) this.resetRedisClient();
			throw new Error("Redis client is not connected");
		}
	}

	private static async requireRedis() {
		await this.connectRedis();
		if (!this._redisClient) {
			throw new Error("Redis client is not connected");
		}
		return this._redisClient;
	}

	/** Production Redis answers PING. The development cache is process-local. */
	static async ping(): Promise<boolean> {
		if (this._clientMode !== "production") return true;
		const timeoutMs = 5_000;
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			const reply = await Promise.race([
				this.requireRedis().then(client => client.ping()),
				new Promise<never>((_, reject) => {
					timer = setTimeout(() => reject(new Error("Redis ping timed out")), timeoutMs);
				}),
			]);
			return reply === "PONG";
		} catch (err) {
			infoLogs(`Redis ping failed: ${safeCacheMessage(err)}`, LogTypes.ERROR, "CACHE");
			this.resetRedisClient();
			return false;
		} finally {
			if (timer) clearTimeout(timer);
		}
	}

	private static ensureInitialized() {
		if (!this._clientMode) {
			this._clientMode = "development";
		}

		if (this._clientMode === "production") {
			this.ensureRedisClient();
			return;
		}

		this.ensureNodeClient();
	}

	/**
	 * Get the client based on the environment
	 */
	static get client() {
		this.ensureInitialized();
		return this._clientMode === "production" ? this._redisClient : this._nodeClient;
	}

	/**
	 * Get the environment
	 */
	static get env() {
		return this._clientMode;
	}

	/**
	 * Initialize the caching client
	 * @param forceEnv Force the environment to be set
	 */
	static init(forceEnv?: CacheEnvironment) {
		const env = (forceEnv ?? config.CACHE_ENV ?? config.NODE_ENV) || "development";

		if (!["development", "production"].includes(env))
			throw new Error(
				"Invalid Caching Environment, expected - ['development', 'production'], received - " + env,
			);

		this._clientMode = env as CacheEnvironment;

		if (env === "production") {
			this.ensureRedisClient();
			void this.connectRedis().catch(() => undefined);
		} else {
			this.ensureNodeClient();
		}

		infoLogs(`Caching Client initialized in '${env}' environment`, LogTypes.LOGS, "CACHE:INIT");
	}

	/**
	 * Expose single function to handle the client write irrespective of the underlying connections
	 * @param key Key to be set
	 * @param value Value to be set
	 * @param ttl Time to live in seconds (0 = no expiry)
	 */
	/**
	 * Set a key only when it is absent. This always uses Redis.
	 * A lost store reports failure instead of accepting the write locally.
	 */
	static async setNx(key: string, value: string, ttlSeconds: number): Promise<boolean> {
		const ttl = Math.ceil(ttlSeconds);
		if (!Number.isFinite(ttl) || ttl <= 0) {
			throw new Error("setNx requires a positive ttl");
		}
		this.ensureRedisClient();
		const timeoutMs = 5_000;
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			const result = await Promise.race([
				this.requireRedis().then(client =>
					client.set(key, value, {
						condition: "NX",
						expiration: { type: "EX", value: ttl },
					}),
				),
				new Promise<never>((_, reject) => {
					timer = setTimeout(() => reject(new Error("Redis setNx timed out")), timeoutMs);
				}),
			]);
			return result === "OK";
		} catch (err) {
			if (err instanceof Error && err.message === "Redis setNx timed out") {
				infoLogs(`Redis setNx timed out: ${safeCacheMessage(err)}`, LogTypes.ERROR, "CACHE");
				this.resetRedisClient();
			}
			throw err;
		} finally {
			if (timer) clearTimeout(timer);
		}
	}

	static async set(key: string, value: string, ttl?: number) {
		this.ensureInitialized();
		const redisUrl = config.REDIS_URL ? new URL(config.REDIS_URL) : undefined;
		const isRedis = this._clientMode === "production";
		return withSpan("cache SET", {
			"db.system": isRedis ? "redis" : "node-cache",
			"db.operation.name": "SET",
			"cache.key": redactCacheKeyForLog(key),
			...(isRedis ? {
				"peer.service": "redis",
				"server.address": redisUrl?.hostname ?? "redis",
				"server.port": Number(redisUrl?.port || "6379"),
				"network.peer.address": redisUrl?.hostname ?? "redis",
			} : {}),
		}, async () => {
			cacheOperations.add(1, { "db.operation.name": "SET" });
			if (this._clientMode === "production") {
				const client = await this.requireRedis();
				if (ttl && ttl > 0) {
					await client.SETEX(key, ttl, value);
				} else {
					await client.SET(key, value);
				}
			} else {
				this._nodeClient.set(key, value, ttl ?? 0);
			}
			if (isSharedAuthCacheKey(key)) {
				sharedL1().delete(key);
			} else {
				sharedL1().set(key, value, ttl ?? 0);
			}
		}, isRedis ? SpanKind.CLIENT : SpanKind.INTERNAL);
	}

	/** Seconds the L2 entry still has to live. A missing key returns 0 so L1 is not filled. */
	private static async remainingTtlSeconds(key: string): Promise<number> {
		try {
			if (this._clientMode === "production") {
				const ttl = await (await this.requireRedis()).ttl(key);
				if (ttl === -2) return 0;
				if (ttl < 0) return l1TtlSeconds(key, 0);
				return ttl;
			}
			const expiresAt = this._nodeClient.getTtl(key);
			if (typeof expiresAt !== "number" || expiresAt <= 0) return l1TtlSeconds(key, 0);
			const remaining = Math.ceil((expiresAt - Date.now()) / 1000);
			return remaining > 0 ? remaining : 0;
		} catch {
			return l1TtlSeconds(key, 0);
		}
	}

	/**
	 * Expose single function to handle the client read irrespective of the underlying connections
	 * @param key Key to be read
	 * @returns Value of the key
	 */
	static async get(key: string): Promise<string | null> {
		this.ensureInitialized();
		const loggedKey = redactCacheKeyForLog(key);
		if (isSharedAuthCacheKey(key)) {
			sharedL1().delete(key);
		} else {
			const local = sharedL1().get(key);
			if (local !== undefined) {
				recordCacheTierHit("l1");
				cacheOperations.add(1, { "db.operation.name": "GET", "cache.tier": "l1" });
				debugLogs(`Cache GET tier=l1 key=${loggedKey} cache_hit=true`, "CACHE:GET");
				return local;
			}
		}
		const redisUrl = config.REDIS_URL ? new URL(config.REDIS_URL) : undefined;
		const isRedis = this._clientMode === "production";
		return withSpan("cache GET", {
			"db.system": isRedis ? "redis" : "node-cache",
			"db.operation.name": "GET",
			"cache.key": redactCacheKeyForLog(key),
			...(isRedis ? {
				"peer.service": "redis",
				"server.address": redisUrl?.hostname ?? "redis",
				"server.port": Number(redisUrl?.port || "6379"),
				"network.peer.address": redisUrl?.hostname ?? "redis",
			} : {}),
		}, async () => {
			cacheOperations.add(1, { "db.operation.name": "GET" });
			const value = this._clientMode === "production"
				? await (await this.requireRedis()).get(key)
				: (this._nodeClient.get(key) as string) || null;
			debugLogs(
				`Cache GET tier=l2 key=${loggedKey} cache_hit=${value !== null}`,
				"CACHE:GET",
			);
			if (value !== null) {
				recordCacheTierHit("l2");
				if (!isSharedAuthCacheKey(key)) {
					const remaining = await this.remainingTtlSeconds(key);
					if (remaining > 0) sharedL1().set(key, value, remaining);
				}
			}
			return value;
		}, isRedis ? SpanKind.CLIENT : SpanKind.INTERNAL);
	}

	/**
	 * Atomically get and delete a key (Redis GETDEL). Used for one-time SAML AuthnRequests.
	 */
	static async getdel(key: string): Promise<string | null> {
		this.ensureInitialized();
		const redisUrl = config.REDIS_URL ? new URL(config.REDIS_URL) : undefined;
		const isRedis = this._clientMode === "production";
		return withSpan("cache GETDEL", {
			"db.system": isRedis ? "redis" : "node-cache",
			"db.operation.name": "GETDEL",
			"cache.key": redactCacheKeyForLog(key),
			...(isRedis ? {
				"peer.service": "redis",
				"server.address": redisUrl?.hostname ?? "redis",
				"server.port": Number(redisUrl?.port || "6379"),
				"network.peer.address": redisUrl?.hostname ?? "redis",
			} : {}),
		}, async () => {
			cacheOperations.add(1, { "db.operation.name": "GETDEL" });
			invalidateSharedL1Key(key);
			if (this._clientMode === "production") {
				const client = await this.requireRedis();
				return await client.getDel(key);
			}
			const value = (this._nodeClient.get(key) as string) || null;
			if (value !== null) {
				this._nodeClient.del(key);
			}
			return value;
		}, isRedis ? SpanKind.CLIENT : SpanKind.INTERNAL);
	}

	/**
	 * Delete a single key from cache
	 * @param key Key to delete
	 */
	static async del(key: string): Promise<void> {
		this.ensureInitialized();
		const redisUrl = config.REDIS_URL ? new URL(config.REDIS_URL) : undefined;
		const isRedis = this._clientMode === "production";
		return withSpan("cache DEL", {
			"db.system": isRedis ? "redis" : "node-cache",
			"db.operation.name": "DEL",
			"cache.key": redactCacheKeyForLog(key),
			...(isRedis ? {
				"peer.service": "redis",
				"server.address": redisUrl?.hostname ?? "redis",
				"server.port": Number(redisUrl?.port || "6379"),
				"network.peer.address": redisUrl?.hostname ?? "redis",
			} : {}),
		}, async () => {
			cacheOperations.add(1, { "db.operation.name": "DEL" });
			invalidateSharedL1Key(key);
			if (this._clientMode === "production") {
				const client = await this.requireRedis();
				await client.del(key);
			} else {
				this._nodeClient.del(key);
			}
		}, isRedis ? SpanKind.CLIENT : SpanKind.INTERNAL);
	}

	/**
	 * Delete all keys matching a glob pattern
	 * @param pattern Glob pattern (e.g. "es:org:123:*")
	 */
	static async delByPattern(pattern: string): Promise<void> {
		this.ensureInitialized();
		const redisUrl = config.REDIS_URL ? new URL(config.REDIS_URL) : undefined;
		const isRedis = this._clientMode === "production";
		return withSpan("cache DEL_PATTERN", {
			"db.system": isRedis ? "redis" : "node-cache",
			"db.operation.name": "DEL_PATTERN",
			"cache.key": redactCacheKeyForLog(pattern),
			...(isRedis ? {
				"peer.service": "redis",
				"server.address": redisUrl?.hostname ?? "redis",
				"server.port": Number(redisUrl?.port || "6379"),
				"network.peer.address": redisUrl?.hostname ?? "redis",
			} : {}),
		}, async () => {
			cacheOperations.add(1, { "db.operation.name": "DEL_PATTERN" });
			invalidateSharedL1Pattern(pattern);
			if (this._clientMode === "production") {
				const client = await this.requireRedis();
				let cursor = "0";
				do {
					const result = await client.scan(cursor, { MATCH: pattern, COUNT: 100 });
					cursor = String(result.cursor);
					if (result.keys.length > 0) {
						await client.del(result.keys);
					}
				} while (cursor !== "0");
			} else {
				const regex = new RegExp("^" + pattern.replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
				const allKeys = this._nodeClient.keys();
				const matching = allKeys.filter(k => regex.test(k));
				if (matching.length > 0) {
					this._nodeClient.del(matching);
				}
			}
		}, isRedis ? SpanKind.CLIENT : SpanKind.INTERNAL);
	}

	/**
	 * Get multiple keys at once
	 * @param keys Array of keys to fetch
	 * @returns Array of values (null for missing keys)
	 */
	static async mget(keys: string[]): Promise<(string | null)[]> {
		this.ensureInitialized();
		if (keys.length === 0) return [];
		const redisUrl = config.REDIS_URL ? new URL(config.REDIS_URL) : undefined;
		const isRedis = this._clientMode === "production";

		return withSpan("cache MGET", {
			"db.system": isRedis ? "redis" : "node-cache",
			"db.operation.name": "MGET",
			"cache.key": keys.map(redactCacheKeyForLog).join(","),
			...(isRedis ? {
				"peer.service": "redis",
				"server.address": redisUrl?.hostname ?? "redis",
				"server.port": Number(redisUrl?.port || "6379"),
				"network.peer.address": redisUrl?.hostname ?? "redis",
			} : {}),
		}, async () => {
			cacheOperations.add(1, { "db.operation.name": "MGET" });
			if (this._clientMode === "production") {
				const client = await this.requireRedis();
				return await client.mGet(keys);
			} else {
				return keys.map(k => (this._nodeClient.get(k) as string) || null);
			}
		}, isRedis ? SpanKind.CLIENT : SpanKind.INTERNAL);
	}

	/**
	 * Check if a key exists in cache
	 * @param key Key to check
	 * @returns true if the key exists
	 */
	static async exists(key: string): Promise<boolean> {
		this.ensureInitialized();
		const redisUrl = config.REDIS_URL ? new URL(config.REDIS_URL) : undefined;
		const isRedis = this._clientMode === "production";
		return withSpan("cache EXISTS", {
			"db.system": isRedis ? "redis" : "node-cache",
			"db.operation.name": "EXISTS",
			"cache.key": redactCacheKeyForLog(key),
			...(isRedis ? {
				"peer.service": "redis",
				"server.address": redisUrl?.hostname ?? "redis",
				"server.port": Number(redisUrl?.port || "6379"),
				"network.peer.address": redisUrl?.hostname ?? "redis",
			} : {}),
		}, async () => {
			cacheOperations.add(1, { "db.operation.name": "EXISTS" });
			if (this._clientMode === "production") {
				const client = await this.requireRedis();
				const result = await client.exists(key);
				return result === 1;
			} else {
				return this._nodeClient.has(key);
			}
		}, isRedis ? SpanKind.CLIENT : SpanKind.INTERNAL);
	}
}
