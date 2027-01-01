import { expect, test } from "bun:test";

import { RELEASE_LOCK } from "./memory-redis.server";
import type { SessionRedis } from "./session-redis";
import {
  commandKey,
  memorySessionKv,
  nextSessionAlarm,
  sessionBaseKey,
  sessionDel,
  sessionGet,
  sessionRedisForNamespace,
  sessionSend,
  type SessionKv,
  type SessionStoreNamespace,
} from "./session-store-engine";

function clock(start = 1_700_000_000_000) {
  let now = start;
  return {
    now: () => now,
    advance(ms: number) {
      now += ms;
    },
  };
}

/** One in-memory object per base key, using the same commands as SessionStoreDO. */
function openNamespace(now: () => number) {
  const objects = new Map<string, SessionKv>();
  const namespace: SessionStoreNamespace = {
    idFromName: (name) => name,
    get(id) {
      const name = String(id);
      const existing = objects.get(name);
      const kv = existing ?? memorySessionKv();
      if (!existing) objects.set(name, kv);
      return {
        get: (key) => Promise.resolve(sessionGet(kv, key, now())),
        del: (key) => Promise.resolve(sessionDel(kv, key, now())),
        send: (command, args) => Promise.resolve(sessionSend(kv, command, args, now())),
      };
    },
  };
  return { redis: sessionRedisForNamespace(namespace), names: () => [...objects.keys()] };
}

function records(redis: SessionRedis) {
  const key = (id: string) => `web:session:${id}`;
  return {
    read: (id: string) => redis.get(key(id)),
    write: (id: string, value: string, seconds: number) => redis.send("SET", [key(id), value, "EX", String(seconds)]),
    replace: (id: string, value: string, seconds: number) =>
      redis.send("SET", [key(id), value, "EX", String(seconds), "XX"]),
    take: (id: string) => redis.send("GETDEL", [key(id)]),
    remove: (id: string) => redis.del(key(id)),
  };
}

test("a record and its lock share one object, and another record does not", async () => {
  const time = clock();
  const store = openNamespace(time.now);
  const session = records(store.redis);
  expect(await session.write("abc", "sealed", 60)).toBe("OK");
  expect(await store.redis.send("SET", ["web:session:abc:lock", "mine", "PX", "15000", "NX"])).toBe("OK");
  expect(store.names()).toEqual(["web:session:abc"]);
  expect(sessionBaseKey(commandKey("SET", ["web:session:abc:lock", "mine", "PX", "15000", "NX"]))).toBe(
    "web:session:abc",
  );
  expect(sessionBaseKey(commandKey("EVAL", [RELEASE_LOCK, "1", "web:session:abc:lock", "mine"]))).toBe(
    "web:session:abc",
  );

  expect(await session.write("other", "sealed", 60)).toBe("OK");
  expect(store.names().sort()).toEqual(["web:session:abc", "web:session:other"]);
  expect(await store.redis.send("SET", ["web:session:other:lock", "mine", "PX", "15000", "NX"])).toBe("OK");
});

test("read, write, replace, take, and remove follow Redis session rules", async () => {
  const time = clock();
  const session = records(openNamespace(time.now).redis);

  expect(await session.read("missing")).toBeNull();
  expect(await session.replace("missing", "revived", 60)).toBeNull();
  expect(await session.read("missing")).toBeNull();

  expect(await session.write("abc", "sealed", 60)).toBe("OK");
  expect(await session.read("abc")).toBe("sealed");
  expect(await session.replace("abc", "next", 60)).toBe("OK");
  expect(await session.read("abc")).toBe("next");

  expect(await session.take("abc")).toBe("next");
  expect(await session.take("abc")).toBeNull();
  expect(await session.read("abc")).toBeNull();
  expect(await session.replace("abc", "revived", 60)).toBeNull();

  expect(await session.write("gone", "sealed", 60)).toBe("OK");
  expect(await session.remove("gone")).toBe(1);
  expect(await session.read("gone")).toBeNull();
  expect(await session.remove("gone")).toBe(0);
});

test("expired records are unreadable, and replace does not revive them", async () => {
  const time = clock();
  const redis = openNamespace(time.now).redis;
  const session = records(redis);
  expect(await session.write("abc", "sealed", 60)).toBe("OK");
  time.advance(59_999);
  expect(await session.read("abc")).toBe("sealed");
  time.advance(1);
  expect(await session.read("abc")).toBeNull();
  expect(await session.replace("abc", "revived", 60)).toBeNull();
  expect(await session.read("abc")).toBeNull();
  expect(await session.take("abc")).toBeNull();

  expect(await redis.send("SET", ["web:session:short", "sealed", "PX", "5"])).toBe("OK");
  time.advance(4);
  expect(await session.read("short")).toBe("sealed");
  time.advance(1);
  expect(await session.read("short")).toBeNull();
});

test("locks are exclusive, release only for the holder, and expire", async () => {
  const time = clock();
  const redis = openNamespace(time.now).redis;
  const lock = "web:session:abc:lock";

  expect(await redis.send("SET", [lock, "mine", "PX", "15000", "NX"])).toBe("OK");
  expect(await redis.send("SET", [lock, "other", "PX", "15000", "NX"])).toBeNull();
  expect(await redis.send("EVAL", [RELEASE_LOCK, "1", lock, "other"])).toBe(0);
  expect(await redis.get(lock)).toBe("mine");
  expect(await redis.send("EVAL", [RELEASE_LOCK, "1", lock, "mine"])).toBe(1);
  expect(await redis.get(lock)).toBeNull();
  expect(await redis.send("SET", [lock, "other", "PX", "15000", "NX"])).toBe("OK");

  time.advance(15_000);
  expect(await redis.send("EVAL", [RELEASE_LOCK, "1", lock, "other"])).toBe(0);
  expect(await redis.send("SET", [lock, "next", "PX", "15000", "NX"])).toBe("OK");
});

test("locked waits out the holder, then runs, and gives up when the wait ends", async () => {
  const redis = openNamespace(() => Date.now()).redis;
  const id = "web:session:held";
  const entered: string[] = [];
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  const first = locked(redis, id, async () => {
    entered.push("first");
    await gate;
  });
  await waitFor(async () => (await redis.get(`${id}:lock`)) != null);
  const second = locked(redis, id, async () => {
    entered.push("second");
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(entered).toEqual(["first"]);
  release();
  await first;
  await second;
  expect(entered).toEqual(["first", "second"]);
  expect(await redis.get(`${id}:lock`)).toBeNull();

  expect(await redis.send("SET", [`${id}:lock`, "held", "PX", "15000", "NX"])).toBe("OK");
  await expect(locked(redis, id, async () => "nope", { waitMs: 40 })).rejects.toThrow(
    "Timed out waiting for the session",
  );
});

test("the alarm follows the soonest live expiry and then the one after it", () => {
  const kv = memorySessionKv();
  const now = 5_000;
  expect(sessionSend(kv, "SET", ["web:session:abc", "sealed", "EX", "30"], now)).toBe("OK");
  expect(sessionSend(kv, "SET", ["web:session:abc:lock", "mine", "PX", "5000"], now)).toBe("OK");
  expect(nextSessionAlarm(kv, now)).toBe(now + 5_000);
  expect(nextSessionAlarm(kv, now + 5_000)).toBe(now + 30_000);
  expect(sessionGet(kv, "web:session:abc:lock", now + 5_000)).toBeNull();
  expect(sessionGet(kv, "web:session:abc", now + 5_000)).toBe("sealed");
  expect(nextSessionAlarm(kv, now + 30_000)).toBeNull();
  expect(sessionGet(kv, "web:session:abc", now + 30_000)).toBeNull();
});

async function locked(
  redis: SessionRedis,
  id: string,
  run: () => Promise<unknown>,
  options?: { waitMs?: number; lockMs?: number },
) {
  const waitMs = options?.waitMs ?? 1_000;
  const lockMs = options?.lockMs ?? 15_000;
  const lock = `${id}:lock`;
  const mine = `token-${Math.random()}`;
  const deadline = Date.now() + waitMs;
  while (!(await redis.send("SET", [lock, mine, "PX", String(lockMs), "NX"]))) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for the session");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  try {
    return await run();
  } finally {
    await redis.send("EVAL", [RELEASE_LOCK, "1", lock, mine]);
  }
}

async function waitFor(ready: () => Promise<boolean>) {
  const deadline = Date.now() + 1_000;
  while (!(await ready())) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for the lock");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
