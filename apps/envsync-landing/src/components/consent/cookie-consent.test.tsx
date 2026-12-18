import { beforeEach, expect, mock, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server.js";

let capturingOptedOut = false;

const init = mock(() => {});
const optOut = mock(() => {
  capturingOptedOut = true;
});
const optIn = mock(() => {
  capturingOptedOut = false;
});
const hasOptedOut = mock(() => capturingOptedOut);
const register = mock(() => {});

mock.module("posthog-js", () => ({
  default: {
    init,
    opt_out_capturing: optOut,
    opt_in_capturing: optIn,
    has_opted_out_capturing: hasOptedOut,
    register,
    identify: mock(() => {}),
    group: mock(() => {}),
    capture: mock(() => {}),
  },
}));

(globalThis as { __APP_VERSION__?: string }).__APP_VERSION__ = "0.0.0-test";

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

const { CookieConsent } = await import("./CookieConsent");
const { applyCookieChoice, requestCookieChoices, resetConsentUiForTests } = await import("./consent-actions");
const { readConsentChoice } = await import("./consent-cookie");
const { initPostHog, resetPostHogForTests } = await import("../../telemetry/posthog");
const { runtimeConfig } = await import("../../utils/runtime-config");
const Footer = (await import("../Footer")).default;

const TEST_KEY = "unit-test-posthog-key";

function render(node: ReactElement): string {
  return renderToStaticMarkup(node);
}

function tag(html: string, testId: string): string {
  const match = html.match(new RegExp(`<[^>]*data-testid="${testId}"[^>]*>`));
  expect(match).not.toBeNull();
  return match?.[0] ?? "";
}

function openedShelf(): string {
  requestCookieChoices();
  return render(createElement(CookieConsent));
}

beforeEach(() => {
  jar.clear();
  capturingOptedOut = false;
  resetConsentUiForTests();
  resetPostHogForTests();
  init.mockClear();
  optOut.mockClear();
  optIn.mockClear();
  hasOptedOut.mockClear();
  register.mockClear();
  runtimeConfig.posthogKey = TEST_KEY;
  runtimeConfig.posthogDisabled = false;
});

test("landing shelf matches the dashboard choice", () => {
  const absent = render(createElement(CookieConsent));
  expect(absent).toContain('data-testid="cookie-consent-shelf"');
  expect(absent).toContain("Cookie choices");
  expect(absent).toContain("Essential cookies stay on either way.");
  expect(absent).toContain("Accept product analytics");
  expect(absent).toContain("Reject non-essential");
  expect(absent).toContain('data-consent="unset"');
  expect(absent).not.toContain(TEST_KEY);
  expect(tag(absent, "cookie-consent-accept")).toContain('aria-checked="false"');
  expect(tag(absent, "cookie-consent-reject")).toContain('aria-checked="false"');
  initPostHog();
  expect(init).not.toHaveBeenCalled();

  applyCookieChoice("accept");
  expect(readConsentChoice()).toBe("accept");
  expect(init).toHaveBeenCalledTimes(1);
  expect(render(createElement(CookieConsent))).not.toContain('data-testid="cookie-consent-shelf"');
  const accepted = openedShelf();
  expect(accepted).toContain('data-consent="accept"');
  expect(tag(accepted, "cookie-consent-accept")).toContain('aria-checked="true"');
  expect(tag(accepted, "cookie-consent-reject")).toContain('aria-checked="false"');
  expect(init).toHaveBeenCalledTimes(1);

  applyCookieChoice("reject");
  expect(readConsentChoice()).toBe("reject");
  expect(optOut).toHaveBeenCalledTimes(1);
  resetConsentUiForTests();
  expect(render(createElement(CookieConsent))).not.toContain('data-testid="cookie-consent-shelf"');
  const rejected = openedShelf();
  expect(rejected).toContain('data-consent="reject"');
  expect(tag(rejected, "cookie-consent-accept")).toContain('aria-checked="false"');
  expect(tag(rejected, "cookie-consent-reject")).toContain('aria-checked="true"');
  resetPostHogForTests();
  init.mockClear();
  initPostHog();
  expect(init).not.toHaveBeenCalled();

  const footer = render(
    createElement(StaticRouter, { location: "/" }, createElement(Footer)),
  );
  expect(footer).toContain(">Cookie choices</a>");
  expect(footer).toContain('data-testid="cookie-choices"');
  expect(footer).not.toContain(TEST_KEY);
});

test("accept after reject opts back in across a reload", () => {
  applyCookieChoice("accept");
  expect(init).toHaveBeenCalledTimes(1);
  expect(optIn).not.toHaveBeenCalled();

  applyCookieChoice("reject");
  expect(optOut).toHaveBeenCalledTimes(1);
  expect(capturingOptedOut).toBe(true);

  // Reload clears the module flags. The SDK opt-out stays in its own store.
  resetPostHogForTests();
  init.mockClear();
  optIn.mockClear();
  optOut.mockClear();
  hasOptedOut.mockClear();

  applyCookieChoice("accept");
  expect(readConsentChoice()).toBe("accept");
  expect(init).toHaveBeenCalledTimes(1);
  expect(hasOptedOut).toHaveBeenCalled();
  expect(optIn).toHaveBeenCalledTimes(1);
  expect(capturingOptedOut).toBe(false);
});
