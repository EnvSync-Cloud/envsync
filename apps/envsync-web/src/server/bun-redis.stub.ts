import type { SessionRedis } from "./session-redis";

/** Workers cannot open Bun's Redis socket. The session store keeps records in memory instead. */
export function openBunRedis(_url: string): SessionRedis | null {
  return null;
}
