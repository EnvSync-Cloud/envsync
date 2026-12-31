import { expect, test } from "bun:test";

import { memoryRedis, RELEASE_LOCK } from "./memory-redis.server";

test("memory session store expires, replaces, and unlocks like Redis", async () => {
  const redis = memoryRedis();
  expect(await redis.send("SET", ["web:session:1", "sealed", "EX", "60"])).toBe("OK");
  expect(await redis.get("web:session:1")).toBe("sealed");
  expect(await redis.send("SET", ["web:session:missing", "next", "EX", "60", "XX"])).toBeNull();
  expect(await redis.send("SET", ["web:session:1", "next", "EX", "60", "XX"])).toBe("OK");
  expect(await redis.send("GETDEL", ["web:session:1"])).toBe("next");
  expect(await redis.get("web:session:1")).toBeNull();

  expect(await redis.send("SET", ["lock", "mine", "PX", "15000", "NX"])).toBe("OK");
  expect(await redis.send("SET", ["lock", "other", "PX", "15000", "NX"])).toBeNull();
  expect(await redis.send("EVAL", [RELEASE_LOCK, "1", "lock", "other"])).toBe(0);
  expect(await redis.send("EVAL", [RELEASE_LOCK, "1", "lock", "mine"])).toBe(1);
  expect(await redis.send("SET", ["lock", "other", "PX", "15000", "NX"])).toBe("OK");

  expect(await redis.send("SET", ["web:session:old", "gone", "PX", "1"])).toBe("OK");
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(await redis.get("web:session:old")).toBeNull();
});
