import { expect, test } from "bun:test";

import { proofChallenge, sessionEnded } from "./session-end";

test("a mismatched or replayed proof keeps the session", () => {
  expect(sessionEnded("DPOP_URL_MISMATCH")).toBe(false);
  expect(sessionEnded("DPOP_REPLAYED")).toBe(false);
  expect(sessionEnded("DPOP_REQUIRED")).toBe(false);
  expect(sessionEnded("DPOP_REPLAY_UNAVAILABLE")).toBe(false);
});

test("a proof challenge is retried without ending the session", () => {
  expect(sessionEnded("DPOP_CHALLENGE")).toBe(false);
  expect(proofChallenge("DPOP_CHALLENGE")).toBe(true);
  expect(proofChallenge("AUTH_RELOGIN_REQUIRED")).toBe(false);
});

test("a rejected credential ends the session", () => {
  expect(sessionEnded("AUTH_RELOGIN_REQUIRED")).toBe(true);
  expect(sessionEnded("AUTH_INVALID")).toBe(true);
  expect(sessionEnded("DPOP_REVOKED")).toBe(true);
  expect(sessionEnded("DPOP_KEY_MISMATCH")).toBe(true);
});
