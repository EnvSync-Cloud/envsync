import { expect, test } from "bun:test";

import { authorizeArmLocation, pkceRedirectAllowlist } from "./authorize-arm";

const STATE = "11111111-1111-4111-8111-111111111111";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

function authorize(redirect: string, state = STATE): string {
  const url = new URL("https://auth.envsync.cloud/oauth/authorize");
  url.searchParams.set("client_id", "envsync-web");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", CHALLENGE);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("redirect_uri", redirect);
  return url.toString();
}

const production = {
  appUrl: "https://app.envsync.cloud",
  landingPageUrl: "https://envsync.cloud",
};

test("production allows the landing card and the app callback", () => {
  const allowed = pkceRedirectAllowlist(production);
  expect(allowed).toContain("https://envsync.cloud/auth");
  expect(allowed).toContain("https://app.envsync.cloud/auth/callback");
  expect(allowed.some((item) => item.includes("localhost"))).toBe(false);
});

test("local dev allows every landing host the card can open", () => {
  const allowed = pkceRedirectAllowlist({
    appUrl: "http://app.localhost:8001",
    landingPageUrl: "http://localhost:8002",
  });
  expect(allowed).toContain("http://localhost:8002/auth");
  expect(allowed).toContain("http://127.0.0.1:8002/auth");
  expect(allowed).toContain("http://lvh.me:8002/auth");
  expect(allowed).toContain("http://landing.lvh.me:8002/auth");
  expect(allowed).toContain("http://app.localhost:8001/auth/callback");
});

test("google and github authorize URLs arm when the redirect is the landing card", () => {
  const allowed = pkceRedirectAllowlist(production);
  const next = authorize("https://envsync.cloud/auth");
  const armed = authorizeArmLocation({
    next,
    state: STATE,
    authUrl: "https://auth.envsync.cloud",
    allowedRedirects: allowed,
  });
  // The provider hop already finished. Both providers share this PKCE authorize URL.
  expect(armed).toBe(next);
  expect(armed).toBe(authorize("https://envsync.cloud/auth"));
});

test("arm rejects another host, a missing challenge, and a cancelled state", () => {
  const allowed = pkceRedirectAllowlist(production);
  const authUrl = "https://auth.envsync.cloud";
  expect(
    authorizeArmLocation({
      next: authorize("https://evil.example/auth"),
      state: STATE,
      authUrl,
      allowedRedirects: allowed,
    }),
  ).toBeNull();
  const stripped = new URL(authorize("https://envsync.cloud/auth"));
  stripped.searchParams.delete("code_challenge");
  expect(
    authorizeArmLocation({ next: stripped.toString(), state: STATE, authUrl, allowedRedirects: allowed }),
  ).toBeNull();
  expect(
    authorizeArmLocation({
      next: "https://accounts.google.com/o/oauth2/v2/auth?state=" + STATE,
      state: STATE,
      authUrl,
      allowedRedirects: allowed,
    }),
  ).toBeNull();
  expect(
    authorizeArmLocation({ next: authorize("https://envsync.cloud/auth", "other"), state: STATE, authUrl, allowedRedirects: allowed }),
  ).toBeNull();
});
