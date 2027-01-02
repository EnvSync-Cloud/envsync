import { afterEach, expect, test } from "bun:test";

import { api, webLoginApi } from "@/lib/api";
import {
  continueSocialSignIn,
  createWebLogin,
  lookupDeviceAuthorization,
  requestPasswordReset,
  selectSocialTenant,
  bindSocialPageShow,
  clearSocialReturnContext,
  consumeSocialReturnContext,
  messageForAuthQueryError,
  readSocialReturnContext,
  rememberSocialReturnContext,
  socialContinueError,
  socialLoginUrl,
  socialReturnTo,
  stripFailedAuthParams,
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

test("cancel and provider rejection get their own sentences", () => {
  const cancelled = socialContinueError("social_cancelled");
  const rejected = socialContinueError("provider_rejected");
  const expired = socialContinueError("invalid_state");
  expect(cancelled).toBe("You cancelled sign-in. You can try again.");
  expect(rejected).toBe("The sign-in provider didn't complete that request. You can try again.");
  expect(expired).toBe("That sign-in link expired. You can try again.");
  expect(cancelled).not.toBe(rejected);
  expect(cancelled).not.toContain("Social sign-in failed");
  expect(rejected).not.toContain("Social sign-in failed");
  expect(socialContinueError("provider_not_found")).toContain("isn't enabled");
  expect(socialContinueError("provider_unavailable")).toContain("isn't available");
  expect(socialContinueError("account_disabled")).toContain("disabled");
  expect(socialContinueError("email_in_use")).toContain("existing password");
  expect(socialContinueError("email_missing")).toContain("verified email");
  expect(socialContinueError(undefined)).toContain("Social sign-in failed");
});

test("a query error uses the same cancel and provider sentences", () => {
  expect(messageForAuthQueryError("social_cancelled")).toBe(socialContinueError("social_cancelled"));
  expect(messageForAuthQueryError("provider_rejected")).toBe(socialContinueError("provider_rejected"));
  expect(messageForAuthQueryError("social_return_failed")).toBe("Sign-in didn't finish. You can try again.");
  expect(messageForAuthQueryError("social_return_failed")).not.toContain("Social sign-in failed");
  expect(messageForAuthQueryError("access_denied")).toBe(socialContinueError("social_cancelled"));
  expect(messageForAuthQueryError("invalid_state")).toBe(socialContinueError("invalid_state"));
  expect(messageForAuthQueryError("server_error")).toBe("");
  expect(messageForAuthQueryError("")).toBe("");
  expect(messageForAuthQueryError(null)).toBe("");
});

test("the social return URL is exactly origin/auth", () => {
  expect(socialReturnTo("https://envsync.cloud")).toBe("https://envsync.cloud/auth");
  expect(socialReturnTo("https://envsync.cloud/")).toBe("https://envsync.cloud/auth");
  const url = new URL(socialLoginUrl("google", socialReturnTo("https://envsync.cloud")));
  expect(url.searchParams.get("envsync_return_to")).toBe("https://envsync.cloud/auth");
  expect(url.searchParams.get("invite_code")).toBeNull();
  expect(url.searchParams.get("sid")).toBeNull();
  expect(url.searchParams.get("email")).toBeNull();
});

test("social return context keeps invite, sid, and email and drops secrets", () => {
  const store = memoryStore();
  rememberSocialReturnContext(store, {
    invite: " inv_1 ",
    sid: " sid_1 ",
    email: " ada@example.com ",
    password: "hunter2",
    token: "secret-token",
  } as unknown as Parameters<typeof rememberSocialReturnContext>[1]);
  const raw = store.getItem("envsync.social.context") ?? "";
  expect(raw).not.toContain("hunter2");
  expect(raw).not.toContain("password");
  expect(raw).not.toContain("secret-token");
  expect(JSON.parse(raw)).toEqual({ invite: "inv_1", sid: "sid_1", email: "ada@example.com" });
  expect(readSocialReturnContext(store)).toEqual({
    invite: "inv_1",
    sid: "sid_1",
    email: "ada@example.com",
  });
});

test("corrupt or blocked sessionStorage does not throw and yields an empty context", () => {
  const corrupt = memoryStore();
  corrupt.setItem("envsync.social.context", "{not-json");
  expect(readSocialReturnContext(corrupt)).toEqual({ invite: "", sid: "", email: "" });
  clearSocialReturnContext(corrupt);
  expect(corrupt.getItem("envsync.social.context")).toBeNull();

  const blocked: Parameters<typeof rememberSocialReturnContext>[0] = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
    removeItem() {
      throw new Error("blocked");
    },
  };
  expect(() => rememberSocialReturnContext(blocked, { invite: "inv", sid: "", email: "" })).not.toThrow();
  expect(readSocialReturnContext(blocked)).toEqual({ invite: "", sid: "", email: "" });
  expect(() => clearSocialReturnContext(blocked)).not.toThrow();
  expect(readSocialReturnContext(null)).toEqual({ invite: "", sid: "", email: "" });
  expect(() => rememberSocialReturnContext(null, { invite: "inv", sid: "sid", email: "a@b.c" })).not.toThrow();
});

test("consume reads the social context once and ignores a later write on the same store", () => {
  const store = memoryStore();
  rememberSocialReturnContext(store, { invite: "inv", sid: "sid", email: "ada@example.com" });
  expect(consumeSocialReturnContext(store)).toEqual({
    invite: "inv",
    sid: "sid",
    email: "ada@example.com",
  });
  expect(store.getItem("envsync.social.context")).toBeNull();
  rememberSocialReturnContext(store, { invite: "next", sid: "", email: "" });
  expect(consumeSocialReturnContext(store)).toEqual({
    invite: "inv",
    sid: "sid",
    email: "ada@example.com",
  });
});

test("failed ticket and error query params are stripped and other context stays", () => {
  expect(
    stripFailedAuthParams(
      "https://envsync.cloud/auth?ticket=one-time&error=social_cancelled&error_description=User+denied&invite_code=inv_1&sid=sid_1#done",
    ),
  ).toBe("/auth?invite_code=inv_1&sid=sid_1#done");
  expect(stripFailedAuthParams("https://envsync.cloud/auth?code=abc&state=ok")).toBe("/auth?code=abc&state=ok");
});

test("pageshow resets loading only when the page was restored from the back-forward cache", () => {
  const target = fakePageShow();
  let backs = 0;
  const stop = bindSocialPageShow(target, () => {
    backs += 1;
  });
  target.emit({ persisted: false });
  expect(backs).toBe(0);
  target.emit({ persisted: true });
  expect(backs).toBe(1);
  stop();
  target.emit({ persisted: true });
  expect(backs).toBe(1);
  expect(target.size).toBe(0);
});

function memoryStore() {
  const items = new Map<string, string>();
  return {
    getItem(key: string) {
      return items.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      items.set(key, value);
    },
    removeItem(key: string) {
      items.delete(key);
    },
  };
}

function fakePageShow() {
  const listeners = new Set<(event: Event) => void>();
  return {
    addEventListener(_type: "pageshow", handler: (event: Event) => void) {
      listeners.add(handler);
    },
    removeEventListener(_type: "pageshow", handler: (event: Event) => void) {
      listeners.delete(handler);
    },
    emit(event: { persisted: boolean }) {
      for (const listener of listeners) listener(event as unknown as Event);
    },
    get size() {
      return listeners.size;
    },
  };
}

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
