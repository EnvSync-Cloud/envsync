import { expect, test } from "bun:test";

import { withDashboardHeaders } from "./dashboard-headers";

/** Workers freezes headers on `Response.redirect` and other runtime responses. */
function immutable(response: Response): Response {
  const headers = new Proxy(response.headers, {
    get(target, prop) {
      if (prop === "set" || prop === "append" || prop === "delete") {
        return () => {
          throw new TypeError("Can't modify immutable headers.");
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return new Proxy(response, {
    get(target, prop) {
      if (prop === "headers") return headers;
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

test("a redirect keeps Location, every Set-Cookie, and an empty body", async () => {
  const headers = new Headers();
  headers.set("location", "https://app.envsync.cloud/acme/projects");
  headers.append("set-cookie", "session=1; Path=/; HttpOnly");
  headers.append("set-cookie", "csrf=2; Path=/; HttpOnly");
  const response = immutable(
    new Response(null, { status: 307, statusText: "Temporary Redirect", headers }),
  );
  expect(() => response.headers.set("Cache-Control", "no-store")).toThrow(/immutable headers/);

  const next = await withDashboardHeaders(response);
  expect(next.status).toBe(307);
  expect(next.statusText).toBe("Temporary Redirect");
  expect(next.headers.get("location")).toBe("https://app.envsync.cloud/acme/projects");
  expect(next.headers.get("cache-control")).toBe("no-store");
  expect(next.headers.getSetCookie()).toEqual([
    "session=1; Path=/; HttpOnly",
    "csrf=2; Path=/; HttpOnly",
  ]);
  expect(await next.text()).toBe("");
});

test("a 302 from Response.redirect is copied instead of edited", async () => {
  const response = immutable(Response.redirect("https://app.envsync.cloud/acme/projects", 302));
  const next = await withDashboardHeaders(response);
  expect(next.status).toBe(302);
  expect(next.headers.get("location")).toBe("https://app.envsync.cloud/acme/projects");
  expect(next.headers.get("cache-control")).toBe("no-store");
  expect(next.body === null || (await next.text()) === "").toBe(true);
});

test("json keeps its body and does not replace a cache policy that is already there", async () => {
  const kept = immutable(
    new Response('{"ok":true}', {
      status: 200,
      headers: { "content-type": "application/json", "cache-control": "private, max-age=30" },
    }),
  );
  const same = await withDashboardHeaders(kept);
  expect(same.headers.get("cache-control")).toBe("private, max-age=30");
  expect(await same.json()).toEqual({ ok: true });

  const fresh = immutable(
    new Response('{"projects":[]}', {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
  const next = await withDashboardHeaders(fresh);
  expect(next.headers.get("cache-control")).toBe("no-store");
  expect(await next.json()).toEqual({ projects: [] });
});

test("a bodyless status is copied without a body", async () => {
  const next = await withDashboardHeaders(immutable(new Response(null, { status: 204 })));
  expect(next.status).toBe(204);
  expect(next.headers.get("cache-control")).toBe("no-store");
  expect(next.body).toBeNull();
});

test("a non-html stream is forwarded once", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"stream":true}'));
      controller.close();
    },
  });
  const next = await withDashboardHeaders(
    immutable(
      new Response(stream, { status: 200, headers: { "content-type": "application/json" } }),
    ),
  );
  expect(next.headers.get("cache-control")).toBe("no-store");
  expect(await next.json()).toEqual({ stream: true });
});

test("html gets the dashboard policy without editing the original headers", async () => {
  const headers = new Headers({ "content-type": "text/html; charset=utf-8" });
  headers.append("set-cookie", "theme=dark; Path=/");
  headers.append("set-cookie", "consent=1; Path=/");
  const html = "<!doctype html><html><body><script>window.__ready = true</script></body></html>";
  const response = immutable(new Response(html, { status: 200, headers }));
  const next = await withDashboardHeaders(response);
  expect(next.status).toBe(200);
  expect(next.headers.get("cache-control")).toBe("no-store");
  expect(next.headers.get("content-security-policy")).toContain("script-src 'self' 'sha256-");
  expect(next.headers.get("content-security-policy")).not.toContain("unsafe-inline");
  expect(next.headers.getSetCookie()).toEqual(["theme=dark; Path=/", "consent=1; Path=/"]);
  expect(await next.text()).toBe(html);
});
