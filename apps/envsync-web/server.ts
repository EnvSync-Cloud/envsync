import { join, normalize } from "node:path";

import { dashboardConnectSources, dashboardContentSecurityPolicy } from "./src/server/csp.server.ts";

import app from "./dist/server/server.js";

const publicDir = join(import.meta.dir, "dist/client");
const YEAR = "public, max-age=31536000, immutable";

/** A built file, or null for an address that belongs to the app. */
async function publicFile(path: string) {
  const file = Bun.file(join(publicDir, normalize(path)));
  if (path.endsWith("/") || !(await file.exists())) return null;
  // Names under `assets` change with their contents.
  const cache = path.startsWith("/assets/") ? YEAR : "public, max-age=3600";
  return new Response(file, { headers: { "Cache-Control": cache } });
}

const server = Bun.serve({
  port: Number(process.env.PORT ?? 8001),
  hostname: "0.0.0.0",
  // A reply from a model can be silent for longer than Bun's usual ten seconds.
  idleTimeout: 120,
  async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
    if (path === "/healthz") return new Response("ok");
    if (request.method === "GET" || request.method === "HEAD") {
      const file = await publicFile(path);
      if (file) return file;
    }
    const response = await app.fetch(request);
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
  },
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await server.stop();
    process.exit(0);
  });
}
console.log(`EnvSync web is ready on port ${server.port}`);
