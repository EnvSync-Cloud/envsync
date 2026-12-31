import "@tanstack/react-start/server-only";
import { RedisClient } from "bun";

import { serverEnv } from "./env.server";
import { newId, seal, storeKey, unseal } from "./seal.server";

const LOCK_MS = 15_000;
const LOCK_WAIT_MS = 50;
const RELEASE =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0";

let client: RedisClient | undefined;
const redis = () => (client ??= new RedisClient(serverEnv().redisUrl));

/** Sealed records in Redis, each named by an ID that only a cookie holds. */
export function sealedStore<T>(prefix: string) {
  const key = (id: string) => `web:${prefix}:${storeKey(id)}`;
  return {
    async read(id: string): Promise<T | null> {
      const sealed = await redis().get(key(id));
      return sealed ? unseal<T>(sealed, serverEnv().secret, id) : null;
    },
    async write(id: string, value: T, seconds: number) {
      const sealed = seal(value, serverEnv().secret, id);
      await redis().send("SET", [key(id), sealed, "EX", String(seconds)]);
    },
    /** Changes a record that still exists. A request that finishes after sign-out must not revive it. */
    async replace(id: string, value: T, seconds: number) {
      const sealed = seal(value, serverEnv().secret, id);
      await redis().send("SET", [key(id), sealed, "EX", String(seconds), "XX"]);
    },
    async take(id: string): Promise<T | null> {
      const sealed = (await redis().send("GETDEL", [key(id)])) as string | null;
      return sealed ? unseal<T>(sealed, serverEnv().secret, id) : null;
    },
    async remove(id: string) {
      await redis().del(key(id));
    },
    /** Runs one at a time per record, across every copy of the server. */
    async locked<R>(id: string, run: () => Promise<R>): Promise<R> {
      const lock = `${key(id)}:lock`;
      const mine = newId();
      const deadline = Date.now() + LOCK_MS;
      while (!(await redis().send("SET", [lock, mine, "PX", String(LOCK_MS), "NX"]))) {
        if (Date.now() > deadline) throw new Error("Timed out waiting for the session");
        await Bun.sleep(LOCK_WAIT_MS);
      }
      try {
        return await run();
      } finally {
        await redis().send("EVAL", [RELEASE, "1", lock, mine]);
      }
    },
  };
}
