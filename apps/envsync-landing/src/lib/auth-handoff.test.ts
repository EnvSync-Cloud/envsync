import { expect, test } from "bun:test";

import { fragmentCallbackUrl } from "./auth-handoff";

test("the app handoff keeps the code in the fragment", () => {
  const url = new URL(
    fragmentCallbackUrl("https://app.envsync.cloud", {
      code: "one-time",
      codeVerifier: "verifier-value",
      redirectUri: "https://envsync.cloud/auth",
    }),
  );
  expect(url.origin).toBe("https://app.envsync.cloud");
  expect(url.pathname).toBe("/auth/callback");
  expect(url.search).toBe("");
  const hash = new URLSearchParams(url.hash.slice(1));
  expect(hash.get("code")).toBe("one-time");
  expect(hash.get("code_verifier")).toBe("verifier-value");
});
