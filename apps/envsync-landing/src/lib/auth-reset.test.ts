import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { PASSWORD_RESET_SENT, readPasswordReset, resetLandingUrl, signInHrefAfterReset } from "@/lib/auth-reset";

test("reset mode keeps the token and ignores every other auth query", () => {
  const storage = memoryStorage();
  expect(readPasswordReset("?mode=reset&token=abc_DEF-123", storage)).toEqual({
    active: true,
    token: "abc_DEF-123",
  });
  expect(storage.get("envsync_password_reset_token")).toBe("abc_DEF-123");
  expect(readPasswordReset("?mode=reset", storage)).toEqual({
    active: true,
    token: "abc_DEF-123",
  });
  expect(readPasswordReset("?token=abc_DEF-123", storage)).toEqual({ active: false, token: "" });
  expect(readPasswordReset("?mode=signin&token=nope", storage)).toEqual({ active: false, token: "" });
  expect(readPasswordReset("", null)).toEqual({ active: false, token: "" });
});

test("leaving reset drops mode and token and keeps the rest of the address", () => {
  expect(signInHrefAfterReset("http://localhost/auth?mode=reset&token=abc_DEF-123&email=ada%40example.com")).toBe(
    "/auth?email=ada%40example.com",
  );
  expect(signInHrefAfterReset("http://localhost/auth?mode=reset")).toBe("/auth");
  expect(signInHrefAfterReset("http://localhost/auth?token=abc_DEF-123#done")).toBe("/auth#done");
  expect(signInHrefAfterReset("http://localhost/auth?mode=signin")).toBe("/auth?mode=signin");
});

test("the confirmation sentence does not say whether the mailbox exists", () => {
  expect(PASSWORD_RESET_SENT).toBe(
    "If an account exists for that email, we sent a password reset link.",
  );
  expect(PASSWORD_RESET_SENT.toLowerCase()).not.toContain("atrium");
});

test("the reset email lands on the auth card through the branded /reset page", () => {
  const template = readFileSync(
    resolve(import.meta.dir, "../../../../docker/atrium/branding/templates/reset.html"),
    "utf8",
  );
  expect(template).toContain(".Brand.SupportURL");
  expect(template).toContain("mode=reset");
  expect(template).toContain(".Token");
  expect(template).toContain('eq (index $segs 3) "auth"');
  expect(template).toContain("envsync_reset_native");
  const landing = resetLandingUrl("https://envsync.cloud/auth", "abc_DEF-123");
  expect(landing).toBe("https://envsync.cloud/auth?mode=reset&token=abc_DEF-123");
  expect(landing).not.toContain("/reset");
});

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem(key: string) {
      return values.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      values.set(key, value);
    },
    get(key: string) {
      return values.get(key);
    },
  };
}
