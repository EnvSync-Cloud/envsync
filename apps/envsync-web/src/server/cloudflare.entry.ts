import handler from "@tanstack/react-start/server-entry";

import { withDashboardHeaders } from "./dashboard-headers";
import { rememberSessionStore } from "./session-binding.server";

export { SessionStoreDO } from "./session-store.do";

/** Copy string bindings onto process.env. nodejs_compat may already have done this, and then the write is a no-op. */
function applyWorkerEnv(env: unknown) {
  if (!env || typeof env !== "object") return;
  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== "string" || value.length === 0 || process.env[key]) continue;
    try {
      process.env[key] = value;
    } catch {
      // process.env is already a read-only view of the same bindings.
    }
  }
}

/** Static files are served by Workers assets. Documents and redirects get the dashboard policy. */
export default {
  async fetch(request: Request, env?: unknown) {
    applyWorkerEnv(env);
    if (env && typeof env === "object" && "SESSION_STORE" in env) {
      rememberSessionStore((env as { SESSION_STORE?: unknown }).SESSION_STORE);
    }
    const path = decodeURIComponent(new URL(request.url).pathname);
    if (path === "/healthz") return new Response("ok");
    const response = await handler.fetch(request);
    return withDashboardHeaders(response);
  },
};
