import { expect, test } from "bun:test";

import { AppError, unlessDpopChallenge } from "@/lib/app-error";

import { readSignIn } from "./sign-in";

const securityChallenge = () =>
  new AppError(
    JSON.stringify({
      method: "GET",
      htu: "http://api.localhost:4000/api/user/me/security",
      ath: "token-hash",
    }),
    401,
    "DPOP_CHALLENGE",
  );

test("GET /api/user/me/security rethrows DPOP_CHALLENGE", async () => {
  const challenge = securityChallenge();
  await expect(readSignIn(() => Promise.reject(challenge))).rejects.toBe(challenge);
});

test("a sign-in service that is away still comes back empty", async () => {
  const written: unknown[] = [];
  const write = console.error;
  console.error = (...args: unknown[]) => {
    written.push(args[0]);
  };
  try {
    expect(await readSignIn(() => Promise.reject(new AppError("away", 503)))).toBeNull();
  } finally {
    console.error = write;
  }
  expect(written).toHaveLength(1);
});

test("a security answer keeps the password and authenticator", async () => {
  const signIn = await readSignIn(async () => ({
    has_password: true,
    mfa_enabled: false,
    passkeys: [{ id: "pk", name: "Laptop", created_at: "2026-01-01T00:00:00Z", last_used_at: null }],
  }));
  expect(signIn).toEqual({
    password: true,
    authenticator: false,
    passkeys: [{ id: "pk", name: "Laptop", createdAt: "2026-01-01T00:00:00Z", lastUsed: null }],
  });
});

test("other dashboard reads keep a fallback but not a proof challenge", async () => {
  const challenge = new AppError(
    JSON.stringify({ method: "GET", htu: "http://api.localhost:4000/api/feature-flags" }),
    401,
    "DPOP_CHALLENGE",
  );
  const flags = Promise.reject(challenge).catch(unlessDpopChallenge(null));
  const envTypes = Promise.reject(challenge).catch(unlessDpopChallenge([]));
  const history = Promise.reject(challenge).catch(unlessDpopChallenge({ pits: [] }));
  const agents = Promise.reject(challenge).catch(unlessDpopChallenge({ items: [] }));
  await expect(Promise.all([flags, envTypes, history, agents])).rejects.toBe(challenge);

  const denied = new AppError("closed", 403);
  await expect(Promise.resolve().then(() => Promise.reject(denied)).catch(unlessDpopChallenge(null))).resolves.toBeNull();
});
