import { RedisClient } from "bun";

import type { SessionRedis } from "./session-redis";

/** Bun's TCP Redis client. The Cloudflare build swaps this file for a stub. */
export function openBunRedis(url: string): SessionRedis {
  return new RedisClient(url);
}
