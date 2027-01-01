import { expect, test } from "bun:test";

import { organizationContinueUrl, pkceStateRequired, planAuthCallback } from "./auth-callback";

const VERIFIER = "a".repeat(43);
const STATE = "11111111-1111-4111-8111-111111111111";

function fragment(params: Record<string, string>): string {
  return `#${new URLSearchParams(params).toString()}`;
}

test("google and github handoffs exchange from the fragment", () => {
  const expected = {
    type: "pkce" as const,
    code: "one-time",
    codeVerifier: VERIFIER,
    redirectUri: "https://envsync.cloud/auth",
    state: STATE,
  };
  // Both providers return the same code shape. The provider name stays on Atrium.
  expect(planAuthCallback("", fragment({
    code: "one-time",
    code_verifier: VERIFIER,
    redirect_uri: "https://envsync.cloud/auth",
    state: STATE,
  }))).toEqual(expected);
  expect(planAuthCallback("", fragment({
    code: "one-time",
    code_verifier: VERIFIER,
    redirect_uri: "https://envsync.cloud/auth",
    state: STATE,
  }))).toEqual(expected);
});

test("a provider cancel does not exchange", () => {
  expect(planAuthCallback("?error=access_denied&state=abc", "")).toEqual({
    type: "cancelled",
    message: "Sign-in was cancelled or the link expired. You can try again.",
  });
  expect(planAuthCallback("", "#error=access_denied")).toMatchObject({ type: "cancelled" });
});

test("a credential in the query is refused", () => {
  expect(planAuthCallback("?code=one-time", fragment({ code_verifier: VERIFIER }))).toEqual({
    type: "reject_query",
  });
  expect(planAuthCallback("?access_token=nope", "")).toEqual({ type: "reject_query" });
});

test("a company sign-in failure stays on the callback", () => {
  expect(planAuthCallback("?error=company", "")).toMatchObject({
    type: "company",
  });
});

test("an empty return is not a session", () => {
  expect(planAuthCallback("", "")).toMatchObject({ type: "cancelled" });
});

test("step-up and the operator session use their own exchanges", () => {
  expect(planAuthCallback("", fragment({ code: "c", state: "su_1" }))).toEqual({
    type: "step_up",
    code: "c",
    state: "su_1",
  });
  expect(planAuthCallback("", fragment({ code: "c", state: STATE }))).toEqual({
    type: "session",
    code: "c",
    state: STATE,
  });
});

test("landing PKCE requires state and the app callback does not", () => {
  expect(pkceStateRequired("https://envsync.cloud/auth")).toBe(true);
  expect(pkceStateRequired("http://localhost:8002/auth")).toBe(true);
  expect(pkceStateRequired("https://app.envsync.cloud/auth/callback")).toBe(false);
  expect(pkceStateRequired("not a url")).toBe(true);
});

test("a tenantless hosted account continues on the landing card", () => {
  expect(organizationContinueUrl("https://envsync.cloud")).toBe("https://envsync.cloud/auth");
  expect(organizationContinueUrl("https://envsync.cloud/")).toBe("https://envsync.cloud/auth");
  expect(organizationContinueUrl(undefined)).toBe("");
  expect(organizationContinueUrl("  ")).toBe("");
});
