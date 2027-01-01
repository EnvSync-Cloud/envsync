import type { SessionRedis } from "./session-redis";

/** Workers cannot open Bun's Redis socket. Sessions on a Worker live in the session Durable Object. */
export function openBunRedis(_url: string): SessionRedis | null {
  return null;
}
