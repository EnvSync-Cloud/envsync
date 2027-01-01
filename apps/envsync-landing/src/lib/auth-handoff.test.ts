import { expect, test } from "bun:test";

import {
  authorizeArmUrl,
  authorizeReturnMatches,
  fragmentCallbackUrl,
  rememberOAuthState,
  takeOAuthState,
} from "./auth-handoff";

const STATE = "11111111-1111-4111-8111-111111111111";

test("the app handoff keeps the code in the fragment", () => {
  const url = new URL(
    fragmentCallbackUrl("https://app.envsync.cloud", {
      code: "one-time",
      codeVerifier: "verifier-value",
      redirectUri: "https://envsync.cloud/auth",
      state: STATE,
    }),
  );
  expect(url.origin).toBe("https://app.envsync.cloud");
  expect(url.pathname).toBe("/auth/callback");
  expect(url.search).toBe("");
  const hash = new URLSearchParams(url.hash.slice(1));
  expect(hash.get("code")).toBe("one-time");
  expect(hash.get("code_verifier")).toBe("verifier-value");
  expect(hash.get("redirect_uri")).toBe("https://envsync.cloud/auth");
  expect(hash.get("state")).toBe(STATE);
});

test("a password handoff omits state", () => {
  const hash = new URLSearchParams(
    new URL(
      fragmentCallbackUrl("https://app.envsync.cloud", {
        code: "one-time",
        codeVerifier: "verifier-value",
        redirectUri: "https://app.envsync.cloud/auth/callback",
      }),
    ).hash.slice(1),
  );
  expect(hash.has("state")).toBe(false);
});

test("authorize arm carries the login URL to the app", () => {
  const login =
    "https://auth.envsync.cloud/oauth/authorize?state=" +
    STATE +
    "&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
  const arm = new URL(authorizeArmUrl("https://app.envsync.cloud", login));
  expect(arm.origin).toBe("https://app.envsync.cloud");
  expect(arm.pathname).toBe("/auth/arm");
  expect(arm.searchParams.get("state")).toBe(STATE);
  expect(arm.searchParams.get("next")).toBe(login);
});

test("authorize arm refuses a login URL with no state", () => {
  expect(() => authorizeArmUrl("https://app.envsync.cloud", "https://auth.envsync.cloud/oauth/authorize")).toThrow(
    "couldn't start sign-in",
  );
});

test("the stored state has to match the authorize return", () => {
  expect(authorizeReturnMatches({ verifier: "v", state: STATE, expected: STATE })).toBe(true);
  expect(authorizeReturnMatches({ verifier: "v", state: STATE, expected: "other-state-value" })).toBe(false);
  expect(authorizeReturnMatches({ verifier: "", state: STATE, expected: STATE })).toBe(false);
  expect(authorizeReturnMatches({ verifier: "v", state: "", expected: "" })).toBe(false);
});

test("oauth state is taken once", () => {
  const store = new Map<string, string>();
  const previous = globalThis.sessionStorage;
  globalThis.sessionStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;
  try {
    rememberOAuthState(STATE);
    expect(takeOAuthState()).toBe(STATE);
    expect(takeOAuthState()).toBe("");
  } finally {
    globalThis.sessionStorage = previous;
  }
});
