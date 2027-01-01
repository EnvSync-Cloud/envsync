import type { SessionRedis } from "./session-redis";

/** The same script Bun sends to Redis so a lock is released only by the request that took it. */
export const RELEASE_LOCK =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0";

type Recorded = { value: string; expiresAt: number };

/**
 * Session store for a Worker preview that has no Redis.
 * Records live in this isolate only, and disappear when the isolate does.
 */
export function memoryRedis(): SessionRedis {
  const records = new Map<string, Recorded>();

  const live = (key: string) => {
    const record = records.get(key);
    if (!record) return null;
    if (record.expiresAt <= Date.now()) {
      records.delete(key);
      return null;
    }
    return record;
  };

  const set = (args: string[]) => {
    const [key, value] = args;
    if (!key || value === undefined) return null;
    let ttlMs = 0;
    let condition: string | undefined;
    for (let i = 2; i < args.length; i++) {
      const flag = args[i]?.toUpperCase();
      if (flag === "EX" || flag === "PX") {
        const amount = Number(args[++i]);
        ttlMs = flag === "PX" ? amount : amount * 1000;
      } else if (flag === "XX" || flag === "NX") {
        condition = flag;
      }
    }
    const current = live(key);
    if (condition === "XX" && !current) return null;
    if (condition === "NX" && current) return null;
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) return null;
    records.set(key, { value, expiresAt: Date.now() + ttlMs });
    return "OK";
  };

  return {
    async get(key) {
      return live(key)?.value ?? null;
    },
    async del(key) {
      return records.delete(key) ? 1 : 0;
    },
    async send(command, args) {
      const name = command.toUpperCase();
      if (name === "GETDEL") {
        const key = args[0] ?? "";
        const value = live(key)?.value ?? null;
        if (value != null) records.delete(key);
        return value;
      }
      if (name === "SET") return set(args);
      if (name === "EVAL") {
        const [script, , lock, mine] = args;
        if (script !== RELEASE_LOCK || !lock) return 0;
        const current = live(lock);
        if (current?.value !== mine) return 0;
        records.delete(lock);
        return 1;
      }
      throw new Error(`Memory session store cannot run ${command}`);
    },
  };
}
