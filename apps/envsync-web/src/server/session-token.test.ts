import { expect, test } from "bun:test";

import { sessionAccessToken, tokenStillGood } from "./session-token";

function jwt(expSeconds: number): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part({ exp: expSeconds })}.sig`;
}

const now = 1_700_000_000_000;

test("company sign-in keeps the API access token that lives only in the jar", () => {
  const access = jwt((now + 60 * 60 * 1000) / 1000);
  const session = { jar: { access_token: access, envsync_csrf: "csrf" } };
  expect(sessionAccessToken(session)).toBe(access);
  expect(tokenStillGood(sessionAccessToken(session), now)).toBe(true);
});

test("a host cookie or a stored token wins over the company jar", () => {
  const host = jwt((now + 60_000) / 1000);
  const stored = jwt((now + 120_000) / 1000);
  const jar = jwt((now + 180_000) / 1000);
  const session = { accessToken: stored, jar: { access_token: jar } };
  expect(sessionAccessToken(session, host)).toBe(host);
  expect(sessionAccessToken(session)).toBe(stored);
});

test("an expired company token is not treated as a live session", () => {
  const access = jwt(now / 1000);
  expect(tokenStillGood(sessionAccessToken({ jar: { access_token: access } }), now)).toBe(false);
  expect(tokenStillGood(sessionAccessToken({ jar: {} }), now)).toBe(false);
});
