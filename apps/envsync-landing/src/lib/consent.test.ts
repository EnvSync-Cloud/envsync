import { afterAll, beforeEach, expect, mock, test } from "bun:test";

import { COOKIE_SERVICES } from "@/content/cookies";

let optedOut = false;
const posthog = {
  init: mock(),
  register: mock(),
  capture: mock(),
  set_config: mock(),
  opt_out_capturing: mock(() => {
    optedOut = true;
  }),
  opt_in_capturing: mock(() => {
    optedOut = false;
  }),
  has_opted_out_capturing: () => optedOut,
};
mock.module("posthog-js", () => ({ default: posthog }));

/** Keeps `name=value` like a browser does, and drops the rest of each assignment. */
const jar = { text: "", last: "", blocked: false };
const before = { document: globalThis.document, location: globalThis.location };
const place = { protocol: "https:", href: "https://www.example/pricing", pathname: "/pricing" };
Object.assign(globalThis, {
  document: {
    get cookie() {
      return jar.text;
    },
    set cookie(assignment: string) {
      jar.last = assignment;
      if (!jar.blocked) jar.text = `other=1; ${assignment.split(";")[0]}`;
    },
  },
  location: place,
});

const { consentCookie, isServiceAllowed, parseConsent, readConsent, saveConsent } =
  await import("@/lib/consent");
const { runtimeConfig } = await import("@/lib/runtime-config");
const { capturePostHogEvent, initPostHog, stopPostHog } = await import("@/telemetry/posthog");

const allowed = () => COOKIE_SERVICES.map(({ id }) => id).filter(isServiceAllowed);
const YES = { categories: { analytics: true }, services: {} };
const NO = { categories: { analytics: false }, services: {} };

beforeEach(() => {
  Object.assign(globalThis, { window: { location: place } });
  stopPostHog();
  Object.assign(jar, { text: "", last: "", blocked: false });
  optedOut = false;
  for (const fn of Object.values(posthog)) if ("mockClear" in fn) fn.mockClear();
  runtimeConfig.posthogKey = "unit-test-posthog-key";
  runtimeConfig.posthogDisabled = false;
});

afterAll(() => {
  delete (globalThis as { window?: unknown }).window;
  Object.assign(globalThis, before);
});

test("nothing is allowed before a choice", () => {
  expect(readConsent()).toBeNull();
  expect(allowed()).toEqual([]);
});

test("each choice is kept in the cookie and read back", () => {
  saveConsent(YES);
  expect(allowed()).toEqual(["posthog", "hyperdx", "opentelemetry"]);
  saveConsent({ ...YES, services: { hyperdx: false } });
  expect(allowed()).toEqual(["posthog", "opentelemetry"]);
  saveConsent({ ...NO, services: { opentelemetry: true } });
  expect(allowed()).toEqual(["opentelemetry"]);
  saveConsent(NO);
  expect(readConsent()).toMatchObject(NO);
  expect(allowed()).toEqual([]);
});

test("the cookie lasts a year, stays on this site and is https only there", () => {
  saveConsent(NO);
  expect(jar.last).toStartWith("envsync_consent=%7B");
  expect(jar.last).toEndWith("; path=/; max-age=31536000; SameSite=Lax; Secure");
  const value = readConsent();
  if (!value) throw new Error("no consent");
  expect(consentCookie(value, false)).not.toContain("Secure");
});

test("the earlier banner's answers still count, for PostHog only", () => {
  jar.text = "envsync_consent=accept";
  expect(allowed()).toEqual(["posthog"]);
  jar.text = "envsync_consent=reject";
  expect(readConsent()).not.toBeNull();
  expect(allowed()).toEqual([]);
});

test("a cookie that doesn't fit counts as no choice", () => {
  const good = { version: 1, updatedAt: "", ...YES };
  const encode = (value: unknown) => encodeURIComponent(JSON.stringify(value));
  expect(parseConsent(encode(good))).not.toBeNull();
  for (const raw of [
    "maybe",
    "%",
    "null",
    "toString",
    encode({ ...good, version: 0 }),
    encode({ ...good, categories: { analytics: "yes" } }),
    encode({ ...good, services: { posthog: 1 } }),
  ])
    expect(parseConsent(raw)).toBeNull();
});

test("a blocked cookie still holds for this visit", () => {
  jar.blocked = true;
  saveConsent(YES);
  expect(jar.text).toBe("");
  expect(isServiceAllowed("posthog")).toBe(true);
  jar.blocked = false;
  saveConsent(NO);
  expect(isServiceAllowed("posthog")).toBe(false);
});

test("PostHog starts only when allowed, and counts the open page once", () => {
  initPostHog();
  saveConsent({ ...YES, services: { posthog: false } });
  initPostHog();
  expect(posthog.init).not.toHaveBeenCalled();

  saveConsent(YES);
  initPostHog();
  initPostHog();
  expect(posthog.init).toHaveBeenCalledTimes(1);
  expect(posthog.capture.mock.calls).toEqual([
    ["$pageview", { $current_url: place.href, route_to: "/pricing" }],
  ]);
});

test("a no in another tab stops events here at once", () => {
  saveConsent(YES);
  initPostHog();
  posthog.capture.mockClear();
  jar.text = "envsync_consent=reject";
  capturePostHogEvent("product.action");
  expect(posthog.capture).not.toHaveBeenCalled();
});

test("stopping PostHog opts out and deletes what it stored, and a later yes opts back in", () => {
  saveConsent(YES);
  initPostHog();
  stopPostHog();
  expect(posthog.opt_out_capturing).toHaveBeenCalledTimes(1);
  expect(posthog.set_config).toHaveBeenCalledWith({ disable_persistence: true });
  initPostHog();
  expect(posthog.opt_in_capturing).toHaveBeenCalledTimes(1);
  expect(posthog.capture).toHaveBeenCalledTimes(2);
});
