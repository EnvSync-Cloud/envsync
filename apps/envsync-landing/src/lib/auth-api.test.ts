import { afterEach, expect, test } from "bun:test";

import { api, webLoginApi } from "@/lib/api";
import {
  continueSocialSignIn,
  createWebLogin,
  selectSocialTenant,
} from "@/lib/auth-api";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("web login sends credentials so the browser can store envsync_login_state", async () => {
  expect(webLoginApi.request.config.WITH_CREDENTIALS).toBe(true);
  expect(webLoginApi.request.config.CREDENTIALS).toBe("include");
  // Invite reads and accepts stay on the cookie-less client.
  expect(api.request.config.WITH_CREDENTIALS).toBe(false);

  const seen: Array<{ url: string; credentials?: RequestCredentials }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ url: String(input), credentials: init?.credentials });
    return new Response(
      JSON.stringify({
        loginUrl: "https://auth.example.test/oauth/authorize?state=abc",
      }),
      { status: 201, headers: { "Content-Type": "application/json" } },
    );
  }) as unknown as typeof fetch;

  const loginUrl = await createWebLogin();
  expect(loginUrl).toBe("https://auth.example.test/oauth/authorize?state=abc");
  expect(seen).toHaveLength(1);
  expect(seen[0]?.url).toContain("/api/access/web");
  expect(seen[0]?.url).not.toContain("/api/access/web/");
  expect(seen[0]?.credentials).toBe("include");
});

test("createWebLogin rejects a login URL the browser must not follow", async () => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ loginUrl: "javascript:alert(1)" }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;

  await expect(createWebLogin()).rejects.toThrow("couldn't start sign-in");
});

test("selectSocialTenant sends credentials so the pin cookie actually lands", async () => {
  // The hosted landing is a different origin than the API; fetch defaults
  // credentials to "same-origin" which drops cookies on cross-origin calls.
  // The server responds with an HttpOnly envsync_social_pin cookie that
  // createWebLogin reads on the next request — without credentials: "include"
  // the browser ignores that Set-Cookie and the chooser silently lands in the
  // last_login winner instead of the picked org (Grok PR 407 High A).
  const seen: Array<{ url: string; credentials?: RequestCredentials; body?: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({
      url: String(input),
      credentials: init?.credentials,
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    return new Response(JSON.stringify({ ready: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as unknown as typeof fetch;

  await selectSocialTenant("continue-token-abc", "user-xyz");

  expect(seen).toHaveLength(1);
  expect(seen[0]?.url).toContain("/api/auth/social/select");
  expect(seen[0]?.credentials).toBe("include");
  expect(seen[0]?.body).toBe(
    JSON.stringify({ continue_token: "continue-token-abc", user_id: "user-xyz" }),
  );
});

test("social continue posts the ticket without attaching cookies", async () => {
  const seen: Array<{ url: string; credentials?: RequestCredentials; body?: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({
      url: String(input),
      credentials: init?.credentials,
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    return new Response(JSON.stringify({ status: "login", email: "ada@example.com" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as unknown as typeof fetch;

  const payload = await continueSocialSignIn("ticket-1");
  expect(payload.status).toBe("login");
  expect(seen).toHaveLength(1);
  expect(seen[0]?.url).toContain("/api/auth/social/continue");
  expect(seen[0]?.credentials).toBeUndefined();
  expect(seen[0]?.body).toBe(JSON.stringify({ ticket: "ticket-1" }));
});
