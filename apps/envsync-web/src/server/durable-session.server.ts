import { env } from "cloudflare:workers";

import { rememberedSessionStore } from "./session-binding.server";
import { sessionRedisForNamespace, sessionStoreNamespace } from "./session-store-engine";
import type { SessionRedis } from "./session-redis";

function namespace() {
  const remembered = rememberedSessionStore();
  if (remembered) return remembered;
  try {
    return sessionStoreNamespace(env.SESSION_STORE);
  } catch {
    return null;
  }
}

/** The Worker session store. Null when this isolate has no SESSION_STORE binding. */
export function openDurableSession(): SessionRedis | null {
  const store = namespace();
  if (!store) return null;
  return sessionRedisForNamespace(store);
}
