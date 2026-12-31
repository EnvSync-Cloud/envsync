import { expect, test } from "bun:test";

import { activeFeatures } from "./features";

const on = { enabled: true };
const off = { enabled: false };

test("without a flag service, entitlements decide", () => {
  expect(activeFeatures(["saml"], null)).toEqual(["saml"]);
  expect(activeFeatures(["saml"], { flags: { saml: off }, degraded: true })).toEqual(["saml"]);
});

test("a flag takes an entitled feature away but never grants one", () => {
  const snapshot = { flags: { saml: off, kms: on }, degraded: false };
  expect(activeFeatures(["saml", "oidc"], snapshot)).toEqual(["oidc"]);
});

test("a flag that isn't an entitlement stands on its own", () => {
  expect(activeFeatures([], { flags: { new_thing: on, other: off }, degraded: false })).toEqual([
    "new_thing",
  ]);
});

test("a defaulted flag is ignored", () => {
  const snapshot = { flags: { saml: { enabled: false, defaulted: true } }, degraded: false };
  expect(activeFeatures(["saml"], snapshot)).toEqual(["saml"]);
});
