import { expect, test } from "bun:test";
import { Miniflare, Response as WorkerResponse } from "miniflare";

const script = `
let inflight = null;
let settled = null;
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/promise-start") {
      inflight = env.EXAMPLE.fetch("https://example.test/slow").then((response) => response.text());
      return new Response("started");
    }
    if (url.pathname === "/promise-join") {
      try {
        return new Response("joined:" + (await inflight));
      } catch (error) {
        return new Response(error.message, { status: 500 });
      }
    }
    if (url.pathname === "/settled-store") {
      settled = await new Response("plain").text();
      return new Response("stored");
    }
    if (url.pathname === "/settled-read") {
      return new Response(String(settled));
    }
    return new Response("no", { status: 404 });
  },
};
`;

test("workerd rejects a promise left in flight by the previous request", async () => {
  const mf = new Miniflare({
    workers: [
      {
        config: {
          name: "cross-request",
          compatibilityDate: "2026-12-31",
          manifest: {
            mainModule: "worker.js",
            modules: {
              "worker.js": { type: "esm", contents: script },
            },
          },
          env: {
            EXAMPLE: {
              type: "fetcher",
              handler: async () => {
                await new Promise((resolve) => setTimeout(resolve, 200));
                return new WorkerResponse("from-origin");
              },
            },
          },
        },
      },
    ],
  });
  try {
    const origin = (await mf.ready).origin;
    expect((await fetch(origin + "/promise-start")).status).toBe(200);
    const joined = await fetch(origin + "/promise-join");
    expect(joined.status).toBe(500);
    expect(await joined.text()).toContain("created by a request that has since ended");
    expect((await fetch(origin + "/settled-store")).status).toBe(200);
    expect(await (await fetch(origin + "/settled-read")).text()).toBe("plain");
  } finally {
    await mf.dispose();
  }
}, 30_000);
