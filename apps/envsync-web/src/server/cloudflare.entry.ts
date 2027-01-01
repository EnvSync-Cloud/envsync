import handler from "@tanstack/react-start/server-entry";

import { dashboardConnectSources, dashboardContentSecurityPolicy } from "./csp.server";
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

/** Same document policy as the Bun server in `server.ts`. Static files are served by Workers assets. */
async function withDashboardHeaders(response: Response) {
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("text/html")) {
    if (!response.headers.has("Cache-Control")) response.headers.set("Cache-Control", "no-store");
    return response;
  }
  const html = await response.text();
  const headers = new Headers(response.headers);
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
  headers.set("Content-Security-Policy", dashboardContentSecurityPolicy(html, dashboardConnectSources()));
  return new Response(html, { status: response.status, statusText: response.statusText, headers });
}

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
