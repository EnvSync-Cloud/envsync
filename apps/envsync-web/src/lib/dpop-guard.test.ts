import { expect, test } from "bun:test";

import { AppError, isDpopChallenge, rethrowDpopChallenge, unlessDpopChallenge } from "./app-error";

const challenge = () =>
  new AppError(JSON.stringify({ method: "GET", htu: "http://api.localhost:4000/api/user/me/security" }), 401, "DPOP_CHALLENGE");

test("a proof challenge is recognized and rethrown", () => {
  const error = challenge();
  expect(isDpopChallenge(error)).toBe(true);
  expect(isDpopChallenge(new AppError("sign in", 401, "AUTH_RELOGIN_REQUIRED"))).toBe(false);
  expect(isDpopChallenge(new Error("no"))).toBe(false);
  expect(() => rethrowDpopChallenge(error)).toThrow(error);
  expect(() => rethrowDpopChallenge(new AppError("closed", 403))).not.toThrow();
});

test("a parallel read does not hide one call's proof challenge", async () => {
  const error = challenge();
  const keys = Promise.resolve(1);
  const security = Promise.reject(error).catch(unlessDpopChallenge(null));
  await expect(Promise.all([keys, security])).rejects.toBe(error);
});
