import type { SessionRedis } from "./session-redis";

/** Bun has no session Durable Object. The Worker build swaps in the real binding. */
export function openDurableSession(): SessionRedis | null {
  return null;
}
