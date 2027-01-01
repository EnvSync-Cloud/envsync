import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { AppError } from "@/lib/app-error";

const savedEnv = {
  API_URL: process.env.API_URL,
  API_INTERNAL_URL: process.env.API_INTERNAL_URL,
  ATRIUM_ISSUER: process.env.ATRIUM_ISSUER,
  ATRIUM_PUBLIC_URL: process.env.ATRIUM_PUBLIC_URL,
  DASHBOARD_URL: process.env.DASHBOARD_URL,
  WEB_SESSION_SECRET: process.env.WEB_SESSION_SECRET,
  REDIS_URL: process.env.REDIS_URL,
};
process.env.API_URL = "http://api.test";
process.env.API_INTERNAL_URL = "http://api.test";
process.env.ATRIUM_ISSUER = "http://auth.test";
delete process.env.ATRIUM_PUBLIC_URL;
process.env.DASHBOARD_URL = "http://app.test";
process.env.WEB_SESSION_SECRET = "envsync-development-session-secret-32b";
delete process.env.REDIS_URL;

const jar = new Map<string, string>();
const deleted: string[] = [];

mock.module("@tanstack/react-start/server-only", () => ({}));
mock.module("@tanstack/react-start/server", () => ({
  getCookie: (name: string) => jar.get(name),
  setCookie: (name: string, value: string) => {
    jar.set(name, value);
  },
  deleteCookie: (name: string) => {
    deleted.push(name);
    jar.delete(name);
  },
  getRequest: () => new Request("http://app.test/auth/callback"),
  getRequestHeader: () => undefined,
  setResponseHeader: () => {},
}));

const { useDpopHeaderReader } = await import("./dpop-attempt.server");
const { armAuthorize, completePkceLogin, finishLogin, startLogin } = await import("./session.server");

const HTU = "http://auth.test/oauth/token";
const originalFetch = globalThis.fetch;

function proof(htu = HTU): string {
  const part = (value: object) =>
    btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  return `${part({ alg: "ES256", typ: "dpop+jwt" })}.${part({ htm: "POST", htu })}.sig`;
}

function useAttempt(id: string, proofs: string[]) {
  useDpopHeaderReader((name) => {
    if (name === "x-envsync-dpop-attempt") return id;
    if (name === "x-envsync-dpop-proofs") return JSON.stringify(proofs);
    return undefined;
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

let exchangeCalls = 0;
let exchangeStatus = 200;
let exchangeBody: unknown = { access_token: "access-token", expires_in: 900 };

function installFetch() {
  exchangeCalls = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/access/web")) {
      const state = new URL(url).searchParams.get("echo-state") ?? "state-1";
      return jsonResponse({ loginUrl: `http://auth.test/oauth/authorize?state=${state}` });
    }
    if (url.endsWith("/api/access/web/exchange")) {
      exchangeCalls += 1;
      return jsonResponse(exchangeBody, exchangeStatus);
    }
    return jsonResponse({ error: "unexpected" }, 500);
  }) as typeof fetch;
}

function loginCookieName(): string | undefined {
  return [...jar.keys()].find((key) => key.includes("envsync_login"));
}

beforeEach(() => {
  jar.clear();
  deleted.length = 0;
  exchangeStatus = 200;
  exchangeBody = { access_token: "access-token", expires_in: 900 };
  useDpopHeaderReader(null);
  installFetch();
});

afterEach(() => {
  useDpopHeaderReader(null);
  globalThis.fetch = originalFetch;
});

afterAll(() => {
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test("a DPoP challenge keeps the login record for the proof retry", async () => {
  const state = "state-1";
  await startLogin();
  const cookie = loginCookieName();
  expect(cookie).toBeTruthy();
  const id = jar.get(cookie!);

  useAttempt("attempt-finish", []);
  await expect(finishLogin("code-1", state)).rejects.toMatchObject({ code: "DPOP_CHALLENGE" });
  expect(exchangeCalls).toBe(0);
  expect(jar.get(cookie!)).toBe(id);
  expect(deleted).not.toContain(cookie);

  useAttempt("attempt-finish", [proof()]);
  const done = await finishLogin("code-1", state);
  expect(done.kind).toBe("session");
  expect(exchangeCalls).toBe(1);
  expect(loginCookieName()).toBeUndefined();

  useAttempt("attempt-finish", [proof(), proof()]);
  await expect(finishLogin("code-1", state)).rejects.toMatchObject({ code: "LOGIN_STATE_INVALID" });
  expect(exchangeCalls).toBe(1);
});

test("a mismatched state is burned before a proof retry can use it", async () => {
  await startLogin();
  useAttempt("attempt-mismatch", []);
  await expect(finishLogin("code-1", "other-state")).rejects.toMatchObject({ code: "LOGIN_STATE_INVALID" });
  expect(loginCookieName()).toBeUndefined();
  expect(exchangeCalls).toBe(0);

  useAttempt("attempt-mismatch", [proof()]);
  await expect(finishLogin("code-1", "state-1")).rejects.toMatchObject({ code: "LOGIN_STATE_INVALID" });
  expect(exchangeCalls).toBe(0);
});

test("landing PKCE keeps the armed state across the proof retry", async () => {
  const state = "landing-state";
  await armAuthorize(state);
  const cookie = loginCookieName();
  expect(cookie).toBeTruthy();

  useAttempt("attempt-pkce", []);
  await expect(
    completePkceLogin("code-1", "v".repeat(43), "http://lvh.me:8002/auth", state),
  ).rejects.toMatchObject({ code: "DPOP_CHALLENGE" });
  expect(jar.has(cookie!)).toBe(true);
  expect(exchangeCalls).toBe(0);

  useAttempt("attempt-pkce", [proof()]);
  const done = await completePkceLogin("code-1", "v".repeat(43), "http://lvh.me:8002/auth", state);
  expect(done.kind).toBe("session");
  expect(exchangeCalls).toBe(1);
  expect(loginCookieName()).toBeUndefined();
});

test("the dashboard callback does not burn a login record it does not check", async () => {
  await armAuthorize("dashboard-state");
  const cookie = loginCookieName();
  useAttempt("attempt-dashboard", [proof()]);
  const done = await completePkceLogin(
    "code-1",
    "v".repeat(43),
    "http://app.test/auth/callback",
    "",
  );
  expect(done.kind).toBe("session");
  expect(jar.has(cookie!)).toBe(true);
});

test("a finished no-organization exchange still spends the login record", async () => {
  await startLogin();
  exchangeStatus = 403;
  exchangeBody = { error: "This account isn't in an organization yet.", code: "NO_ORGANIZATION" };
  useAttempt("attempt-no-org", [proof()]);
  const done = await finishLogin("code-1", "state-1");
  expect(done).toEqual({ kind: "no_organization", continueAt: "" });
  expect(exchangeCalls).toBe(1);
  expect(loginCookieName()).toBeUndefined();

  useAttempt("attempt-no-org-again", [proof()]);
  await expect(finishLogin("code-1", "state-1")).rejects.toBeInstanceOf(AppError);
  expect(exchangeCalls).toBe(1);
});
