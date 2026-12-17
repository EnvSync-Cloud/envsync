import { beforeEach, expect, mock, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const init = mock(() => {});
const optOut = mock(() => {});
const optIn = mock(() => {});
const register = mock(() => {});

mock.module("posthog-js", () => ({
  default: {
    init,
    opt_out_capturing: optOut,
    opt_in_capturing: optIn,
    register,
    identify: mock(() => {}),
    group: mock(() => {}),
    capture: mock(() => {}),
  },
}));

type CookieJar = {
  cookie: string;
  lastAssignment: string;
  clear: () => void;
};

function installCookieJar(): CookieJar {
  const store = new Map<string, string>();
  const jar: CookieJar = {
    lastAssignment: "",
    get cookie() {
      return [...store.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
    },
    set cookie(raw: string) {
      this.lastAssignment = raw;
      const [pair, ...attrs] = raw.split(";").map((part) => part.trim());
      const eq = pair.indexOf("=");
      if (eq <= 0) return;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const maxAge = attrs.find((attr) => attr.toLowerCase().startsWith("max-age="));
      if (maxAge && Number(maxAge.split("=")[1]) <= 0) {
        store.delete(name);
        return;
      }
      store.set(name, value);
    },
    clear() {
      store.clear();
      this.lastAssignment = "";
    },
  };
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    writable: true,
    value: jar,
  });
  return jar;
}

const jar = installCookieJar();

const { CookieConsent, CookieConsentFooter } = await import("./CookieConsent");
const { applyCookieChoice, requestCookieChoices, resetConsentUiForTests } = await import("./consent-actions");
const { CONSENT_MAX_AGE_SECONDS, readConsentChoice } = await import("./consent-cookie");
const { initPostHog, resetPostHogForTests } = await import("../../telemetry/posthog");
const { runtimeConfig } = await import("../../utils/runtime-config");

const TEST_KEY = "unit-test-posthog-key";

function render(node: ReactElement): string {
  return renderToStaticMarkup(node);
}

function tag(html: string, testId: string): string {
  const match = html.match(new RegExp(`<[^>]*data-testid="${testId}"[^>]*>`));
  expect(match).not.toBeNull();
  return match?.[0] ?? "";
}

beforeEach(() => {
  jar.clear();
  resetConsentUiForTests();
  resetPostHogForTests();
  init.mockClear();
  optOut.mockClear();
  optIn.mockClear();
  register.mockClear();
  runtimeConfig.posthogKey = TEST_KEY;
  runtimeConfig.posthogDisabled = false;
});

test("banner blocks analytics until a choice", () => {
  const html = render(createElement(CookieConsent));
  expect(html).toContain('data-testid="cookie-consent-shelf"');
  expect(html).toContain("Cookie choices");
  expect(html).toContain("Essential cookies stay on either way.");
  expect(html).toContain("Accept product analytics");
  expect(html).toContain("Reject non-essential");
  expect(html).toContain('data-consent="unset"');
  expect(html).not.toContain(TEST_KEY);
  expect(tag(html, "cookie-consent-accept")).toContain('aria-checked="false"');
  expect(tag(html, "cookie-consent-reject")).toContain('aria-checked="false"');
  initPostHog();
  expect(init).not.toHaveBeenCalled();
});

test("reject keeps analytics off", () => {
  applyCookieChoice("reject");
  expect(jar.cookie).toContain("envsync_consent=reject");
  expect(jar.lastAssignment).toBe(
    `envsync_consent=reject; path=/; max-age=${CONSENT_MAX_AGE_SECONDS}; SameSite=Lax`,
  );
  expect(readConsentChoice()).toBe("reject");
  initPostHog();
  expect(init).not.toHaveBeenCalled();
  expect(optOut).not.toHaveBeenCalled();
  const html = render(createElement(CookieConsent));
  expect(html).not.toContain('data-testid="cookie-consent-shelf"');
  expect(html).not.toContain(TEST_KEY);
});

test("accept inits once and can be reopened", () => {
  applyCookieChoice("accept");
  applyCookieChoice("accept");
  expect(jar.cookie).toContain("envsync_consent=accept");
  expect(jar.lastAssignment).toContain(`max-age=${CONSENT_MAX_AGE_SECONDS}`);
  expect(init).toHaveBeenCalledTimes(1);

  const closed = render(createElement(CookieConsent));
  expect(closed).not.toContain('data-testid="cookie-consent-shelf"');

  const footer = render(createElement(CookieConsentFooter));
  expect(footer).toContain(">Cookie choices</a>");
  expect(footer).toContain('data-testid="cookie-choices"');
  expect(footer).toContain('data-testid="cookie-consent-footer"');

  requestCookieChoices();
  const reopened = render(createElement(CookieConsent));
  expect(reopened).toContain('data-testid="cookie-consent-shelf"');
  expect(reopened).toContain('data-consent="accept"');
  expect(reopened).not.toContain(TEST_KEY);
  expect(tag(reopened, "cookie-consent-accept")).toContain('aria-checked="true"');
  expect(tag(reopened, "cookie-consent-reject")).toContain('aria-checked="false"');
  expect(init).toHaveBeenCalledTimes(1);
});

test("a bad cookie asks again", () => {
  document.cookie = "envsync_consent=maybe";
  expect(readConsentChoice()).toBe("invalid");
  const html = render(createElement(CookieConsent));
  expect(html).toContain('data-testid="cookie-consent-shelf"');
  expect(html).toContain('data-consent="unset"');
  expect(tag(html, "cookie-consent-accept")).toContain('aria-checked="false"');
  expect(tag(html, "cookie-consent-reject")).toContain('aria-checked="false"');
  initPostHog();
  expect(init).not.toHaveBeenCalled();
});

test("switching to reject opts out when analytics was started", () => {
  applyCookieChoice("accept");
  expect(init).toHaveBeenCalledTimes(1);
  applyCookieChoice("reject");
  expect(optOut).toHaveBeenCalledTimes(1);
  expect(readConsentChoice()).toBe("reject");
  applyCookieChoice("accept");
  expect(init).toHaveBeenCalledTimes(1);
  expect(optIn).toHaveBeenCalledTimes(1);
  applyCookieChoice("reject");
  resetPostHogForTests();
  init.mockClear();
  optOut.mockClear();
  initPostHog();
  expect(init).not.toHaveBeenCalled();
  expect(readConsentChoice()).toBe("reject");
});
