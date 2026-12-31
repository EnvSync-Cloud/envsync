import { expect, test } from "bun:test";

import { codeChallengeS256, createCodeVerifier } from "./pkce";

test("S256 challenge matches the RFC 7636 appendix B vector", async () => {
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  expect(await codeChallengeS256(verifier)).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

test("a fresh verifier is unreserved and long enough for S256", () => {
  const verifier = createCodeVerifier();
  expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
});
