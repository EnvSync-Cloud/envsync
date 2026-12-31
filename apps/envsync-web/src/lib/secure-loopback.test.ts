import { expect, test } from "bun:test";

import { secureLoopbackUrl } from "./secure-loopback";

test("http lvh.me becomes the matching localhost name and keeps the fragment", () => {
  const next = secureLoopbackUrl(
    "http://app.lvh.me:8001/auth/callback#code=abc&code_verifier=def&redirect_uri=http%3A%2F%2Fapp.lvh.me%3A8001%2Fauth%2Fcallback",
  );
  expect(next).toBe(
    "http://app.localhost:8001/auth/callback#code=abc&code_verifier=def&redirect_uri=http%3A%2F%2Fapp.lvh.me%3A8001%2Fauth%2Fcallback",
  );
});

test("secure and already-local origins stay put", () => {
  expect(secureLoopbackUrl("https://app.envsync.cloud/projects")).toBeNull();
  expect(secureLoopbackUrl("http://app.localhost:8001/projects")).toBeNull();
  expect(secureLoopbackUrl("http://localhost:8001/auth/callback")).toBeNull();
  expect(secureLoopbackUrl("http://127.0.0.1:8001/auth/callback")).toBeNull();
});
