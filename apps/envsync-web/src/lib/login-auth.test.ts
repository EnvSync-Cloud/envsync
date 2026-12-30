import { describe, expect, test } from "bun:test";

import {
  isPublicAuthPath,
  isSafeHttpRedirectUrl,
  landingAuthUrl,
  readLoginMethod,
  rememberLoginMethod,
  requestSsoRedirectUrl,
  shouldRedirectUnauthenticated,
  SSO_START_ERROR,
  ssoErrorFromSearch,
  withPasskeyLogin,
} from "./login-auth";

describe("isPublicAuthPath", () => {
  test("keeps the setup, callback, onboard-complete, and self-host invite routes public", () => {
    expect(isPublicAuthPath("/setup")).toBe(true);
    expect(isPublicAuthPath("/auth/callback")).toBe(true);
    expect(isPublicAuthPath("/onboard/complete")).toBe(true);
    expect(isPublicAuthPath("/accept-invite/abc123")).toBe(true);
  });

  test("the deleted /login and /onboarding/accept-user-invite paths are no longer public", () => {
    expect(isPublicAuthPath("/login")).toBe(false);
    expect(isPublicAuthPath("/onboarding/accept-user-invite/abc")).toBe(false);
  });

  test("product routes are never public", () => {
    expect(isPublicAuthPath("/")).toBe(false);
    expect(isPublicAuthPath("/dashboard")).toBe(false);
    expect(isPublicAuthPath("/organisation")).toBe(false);
  });
});

describe("shouldRedirectUnauthenticated", () => {
  test("never bounces /onboard/complete or a hydrated session", () => {
    expect(
      shouldRedirectUnauthenticated("/onboard/complete", {
        accessToken: null,
        errorCode: "AUTH_MISSING",
      }),
    ).toBe(false);
    expect(
      shouldRedirectUnauthenticated("/", {
        accessToken: "dpop-access",
        errorCode: "AUTH_MISSING",
      }),
    ).toBe(false);
  });

  test("sends a missing session on a product route to sign-in", () => {
    expect(
      shouldRedirectUnauthenticated("/", { accessToken: null, errorCode: "AUTH_MISSING" }),
    ).toBe(true);
    expect(
      shouldRedirectUnauthenticated("/", { accessToken: "stale", errorCode: "DPOP_REVOKED" }),
    ).toBe(true);
  });
});

describe("landingAuthUrl", () => {
  test("strips app. from the dashboard subdomain to reach the landing site", () => {
    expect(
      landingAuthUrl({
        protocol: "https:",
        host: "app.envsync.cloud",
        hostname: "app.envsync.cloud",
      }),
    ).toBe("https://envsync.cloud/auth");
  });

  test("uses the landing dev port on lvh.me / localhost without an app. prefix", () => {
    expect(
      landingAuthUrl({ protocol: "http:", host: "lvh.me:8001", hostname: "lvh.me" }),
    ).toBe("http://lvh.me:8002/auth");
    expect(
      landingAuthUrl({ protocol: "http:", host: "localhost:8001", hostname: "localhost" }),
    ).toBe("http://localhost:8002/auth");
  });

  test("strips app. and pins the landing dev port on app.lvh.me", () => {
    expect(
      landingAuthUrl({
        protocol: "http:",
        host: "app.lvh.me:8001",
        hostname: "app.lvh.me",
      }),
    ).toBe("http://lvh.me:8002/auth");
  });

  test("falls back to same-origin /auth when no convention fits", () => {
    expect(
      landingAuthUrl({
        protocol: "https:",
        host: "dashboard.operator.example",
        hostname: "dashboard.operator.example",
      }),
    ).toBe("https://dashboard.operator.example/auth");
  });
});

describe("readLoginMethod", () => {
  test("stores envsync or sso and ignores anything else", () => {
    const store = new Map<string, string>();
    const previous = globalThis.sessionStorage;
    globalThis.sessionStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    } as Storage;
    try {
      expect(readLoginMethod()).toBe("unknown");
      rememberLoginMethod("sso");
      expect(readLoginMethod()).toBe("sso");
      rememberLoginMethod("envsync");
      expect(readLoginMethod()).toBe("envsync");
      store.set("envsync_login_method", "password");
      expect(readLoginMethod()).toBe("unknown");
    } finally {
      globalThis.sessionStorage = previous;
    }
  });
});

describe("ssoErrorFromSearch", () => {
  test("maps ?sso=failed to the generic chooser error", () => {
    expect(ssoErrorFromSearch("failed")).toBe(SSO_START_ERROR);
    expect(ssoErrorFromSearch(null)).toBeNull();
    expect(ssoErrorFromSearch("ok")).toBeNull();
  });
});

describe("withPasskeyLogin", () => {
  test("sets passkey=1 on an authorize URL", () => {
    expect(
      withPasskeyLogin("http://auth.lvh.me:8080/oauth/authorize?client_id=web&state=abc"),
    ).toBe("http://auth.lvh.me:8080/oauth/authorize?client_id=web&state=abc&passkey=1");
  });

  test("replaces an existing passkey query and accepts relative URLs", () => {
    expect(withPasskeyLogin("http://auth.lvh.me:8080/login?passkey=0")).toBe(
      "http://auth.lvh.me:8080/login?passkey=1",
    );
    expect(withPasskeyLogin("/oauth/authorize?client_id=web")).toBe(
      "/oauth/authorize?client_id=web&passkey=1",
    );
  });
});

describe("isSafeHttpRedirectUrl", () => {
  test("allows http(s) IdP URLs", () => {
    expect(isSafeHttpRedirectUrl("https://idp.example.com/sso?SAMLRequest=abc")).toBe(true);
    expect(isSafeHttpRedirectUrl("http://localhost:8080/auth")).toBe(true);
  });

  test("rejects non-http schemes and garbage", () => {
    expect(isSafeHttpRedirectUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpRedirectUrl("data:text/html,hi")).toBe(false);
    expect(isSafeHttpRedirectUrl("/relative")).toBe(false);
    expect(isSafeHttpRedirectUrl("not a url")).toBe(false);
  });
});

describe("requestSsoRedirectUrl", () => {
  test("POSTs JSON with credentials and returns a safe redirect_url", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const redirectUrl = "https://idp.example.com/sso?SAMLRequest=abc";
    const fetchImpl: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify({ redirect_url: redirectUrl, request_id: "req_1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const result = await requestSsoRedirectUrl("http://api.lvh.me:4000/", "acme corp", fetchImpl);

    expect(result).toBe(redirectUrl);
    expect(calls).toHaveLength(1);
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.credentials).toBe("include");
    expect(calls[0].init.body).toBe("{}");
    expect(calls[0].url).toBe("http://api.lvh.me:4000/api/saml/sso/acme%20corp");
  });

  test("returns null for 404, missing redirect_url, or unsafe schemes", async () => {
    const notFound = await requestSsoRedirectUrl("http://api.lvh.me:4000", "missing", async () =>
      new Response(JSON.stringify({ error: "SSO is not available", code: "SSO_NOT_AVAILABLE" }), { status: 404 }),
    );
    expect(notFound).toBeNull();

    const missingUrl = await requestSsoRedirectUrl("http://api.lvh.me:4000", "acme", async () =>
      new Response(JSON.stringify({ request_id: "req_1" }), { status: 200 }),
    );
    expect(missingUrl).toBeNull();

    const unsafe = await requestSsoRedirectUrl("http://api.lvh.me:4000", "acme", async () =>
      new Response(JSON.stringify({ redirect_url: "javascript:alert(1)" }), { status: 200 }),
    );
    expect(unsafe).toBeNull();
  });
});
