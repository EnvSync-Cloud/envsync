import { afterEach, expect, test } from "bun:test";

import { api, webLoginApi } from "@/lib/api";
import {
  continueSocialSignIn,
  createWebLogin,
  lookupDeviceAuthorization,
  requestPasswordReset,
  selectSocialTenant,
  socialContinueError,
  socialLoginUrl,
  submitPasswordReset,
  submitPasswordSignIn,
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
  expect(seen[0]?.url).not.toContain("social_pin=");
  expect(seen[0]?.credentials).toBe("include");
});

test("createWebLogin sends this tab's social pin on the request, not in a cookie", async () => {
  const seen: Array<{ url: string; credentials?: RequestCredentials; cookie?: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    seen.push({
      url: String(input),
      credentials: init?.credentials,
      cookie: headers.get("cookie") ?? undefined,
    });
    return new Response(
      JSON.stringify({
        loginUrl: "https://auth.example.test/oauth/authorize?state=tab-a",
      }),
      { status: 201, headers: { "Content-Type": "application/json" } },
    );
  }) as unknown as typeof fetch;

  const loginUrl = await createWebLogin("pin-from-this-tab");
  expect(loginUrl).toBe("https://auth.example.test/oauth/authorize?state=tab-a");
  expect(seen).toHaveLength(1);
  expect(seen[0]?.url).toContain("social_pin=pin-from-this-tab");
  expect(seen[0]?.url).not.toContain("envsync_social_pin");
  expect(seen[0]?.credentials).toBe("include");
  expect(seen[0]?.cookie ?? "").not.toContain("pin-from-this-tab");
});

test("password sign-in surfaces an Atrium MFA refusal", async () => {
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        error: "Multi-factor authentication is required. Finish signing in in the browser.",
        code: "MFA_REQUIRED",
      }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    )) as unknown as typeof fetch;
  await expect(
    submitPasswordSignIn({
      email: "ada@example.com",
      password: "secret",
      codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    }),
  ).rejects.toThrow("Multi-factor authentication is required");
});

test("forgot password posts the email and treats every 200 as sent", async () => {
  const seen: Array<{ url: string; body?: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({
      url: String(input),
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    return new Response(JSON.stringify({ status: "ok" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as unknown as typeof fetch;
  await requestPasswordReset("ada@example.com");
  expect(seen).toHaveLength(1);
  expect(seen[0]?.url).toContain("/api/access/password/forgot");
  expect(seen[0]?.body).toBe(JSON.stringify({ email: "ada@example.com" }));
});

test("forgot password hides a response that would reveal a missing account", async () => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: "User does not exist" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;
  await expect(requestPasswordReset("ada@example.com")).rejects.toThrow("couldn't send a reset email");
});

test("reset password posts the token and surfaces a policy failure", async () => {
  const seen: string[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    seen.push(typeof init?.body === "string" ? init.body : "");
    return new Response(JSON.stringify({ error: "password must be at least 8 characters" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }) as unknown as typeof fetch;
  await expect(
    submitPasswordReset({ token: "abc_DEF-1234567890", password: "short" }),
  ).rejects.toThrow("at least 8 characters");
  expect(seen[0]).toBe(
    JSON.stringify({ token: "abc_DEF-1234567890", password: "short" }),
  );
});

test("password sign-in refuses a body that contains tokens", async () => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ code: "abc", access_token: "nope" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;
  await expect(
    submitPasswordSignIn({
      email: "ada@example.com",
      password: "secret",
      codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    }),
  ).rejects.toThrow("must not hold");
});

test("createWebLogin rejects a login URL the browser must not follow", async () => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ loginUrl: "javascript:alert(1)" }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;

  await expect(createWebLogin()).rejects.toThrow("couldn't start sign-in");
});

test("selectSocialTenant returns this tab's pin from the body", async () => {
  // The pin is per response, not a browser-wide cookie. Two tabs each keep
  // the id they received and pass it to their own createWebLogin call.
  const seen: Array<{ url: string; credentials?: RequestCredentials; body?: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({
      url: String(input),
      credentials: init?.credentials,
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    return new Response(JSON.stringify({ ready: true, pin: "opaque-pin-id" }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Set-Cookie": "envsync_social_pin=ignored; HttpOnly",
      },
    });
  }) as unknown as typeof fetch;

  const pin = await selectSocialTenant("continue-token-abc", "user-xyz");

  expect(pin).toBe("opaque-pin-id");
  expect(seen).toHaveLength(1);
  expect(seen[0]?.url).toContain("/api/auth/social/select");
  expect(seen[0]?.credentials).toBeUndefined();
  expect(seen[0]?.body).toBe(
    JSON.stringify({ continue_token: "continue-token-abc", user_id: "user-xyz" }),
  );
});

test("selectSocialTenant fails when the response has no pin", async () => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ ready: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;

  await expect(selectSocialTenant("continue-token-abc", "user-xyz")).rejects.toThrow(
    "couldn't select that organization",
  );
});

test("google and github start at the same Atrium social path", () => {
  const returnTo = "https://envsync.cloud/auth";
  const google = new URL(socialLoginUrl("google", returnTo));
  const github = new URL(socialLoginUrl("github", returnTo));
  expect(google.origin).toBe(github.origin);
  expect(google.pathname).toBe("/login/social/google");
  expect(github.pathname).toBe("/login/social/github");
  expect(google.searchParams.get("envsync_return_to")).toBe(returnTo);
  expect(github.searchParams.get("envsync_return_to")).toBe(returnTo);
  expect(google.search).not.toContain("client_secret");
  expect(github.search).not.toContain("client_secret");
  expect(google.search).not.toContain("code_verifier");
});

test("a cancelled or rejected social ticket stays on the sign-in card", () => {
  expect(socialContinueError("invalid_state")).toContain("cancelled");
  expect(socialContinueError("provider_rejected")).toBe(socialContinueError("invalid_state"));
  expect(socialContinueError("provider_not_found")).toContain("isn't enabled");
  expect(socialContinueError("provider_unavailable")).toContain("isn't available");
  expect(socialContinueError("account_disabled")).toContain("disabled");
  expect(socialContinueError("email_in_use")).toContain("existing password");
  expect(socialContinueError("email_missing")).toContain("verified email");
  expect(socialContinueError(undefined)).toContain("Social sign-in failed");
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

test("device lookup sends the login code with credentials and no user id", async () => {
  const seen: Array<{ url: string; credentials?: RequestCredentials; body?: string; csrf?: string; dpop?: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    seen.push({
      url: String(input),
      credentials: init?.credentials,
      body: typeof init?.body === "string" ? init.body : undefined,
      csrf: headers.get("X-CSRF-Token") ?? "",
      dpop: headers.get("DPoP") ?? "",
    });
    return new Response(
      JSON.stringify({
        user_code: "ABCD-EFGH",
        client_name: "EnvSync CLI",
        scopes: [],
        status: "pending",
        expires_at: "2099-01-02T00:00:00.000Z",
        account: { email: "ada@example.com" },
        csrf_token: "csrf-1",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as unknown as typeof fetch;

  const view = await lookupDeviceAuthorization({
    userCode: "ABCD-EFGH",
    code: "auth-code",
    codeVerifier: "v".repeat(43),
    redirectUri: "https://envsync.cloud/auth",
    csrfToken: "csrf-1",
  });
  expect(view.client_name).toBe("EnvSync CLI");
  expect(seen[0]?.credentials).toBe("include");
  expect(seen[0]?.url).toContain("/api/auth/device/lookup");
  expect(seen[0]?.csrf).toBe("csrf-1");
  expect(seen[0]?.dpop?.split(".").length).toBe(3);
  expect(seen[0]?.body).not.toContain("user_id");
  expect(seen[0]?.body).toContain("auth-code");
});
