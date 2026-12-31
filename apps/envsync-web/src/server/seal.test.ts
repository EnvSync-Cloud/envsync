import { expect, test } from "bun:test";

import { newId, seal, storeKey, unseal } from "./seal.server";

const secret = "a-secret-that-is-long-enough-for-this";

test("a record opens only with its own cookie and secret", () => {
  const id = newId();
  const sealed = seal({ token: "abc" }, secret, id);
  expect(unseal<{ token: string }>(sealed, secret, id)).toEqual({ token: "abc" });
  expect(unseal(sealed, secret, newId())).toBeNull();
  expect(unseal(sealed, "another secret", id)).toBeNull();
  expect(sealed).not.toContain("abc");
});

test("a changed or cut record is refused", () => {
  const id = newId();
  const bytes = Buffer.from(seal({ token: "abc" }, secret, id), "base64url");
  bytes[bytes.length - 1]! ^= 1;
  expect(unseal(bytes.toString("base64url"), secret, id)).toBeNull();
  expect(unseal("", secret, id)).toBeNull();
});

test("the store never holds the cookie itself", () => {
  const id = newId();
  expect(storeKey(id)).not.toBe(id);
  expect(storeKey(id)).toBe(storeKey(id));
});
