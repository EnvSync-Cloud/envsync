import { beforeEach, expect, mock, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let capturingOptedOut = false;
let initedToken = "";
const capturedEvents: string[] = [];

function readStoredOptOut(): boolean | null {
  if (typeof localStorage === "undefined") return null;
  const token = initedToken || "unit-test-posthog-key";
  const raw = localStorage.getItem(`__ph_opt_in_out_${token}`);
  if (raw == null) return null;
  return raw === "0";
}

const init = mock((key: string) => {
  initedToken = key;
  const target = globalThis.window;
  if (!target || typeof target.addEventListener !== "function") return;
  target.addEventListener("pagehide", () => {
    capture("$pageleave");
  });
});
const optOut = mock(() => {
  capturingOptedOut = true;
  if (typeof localStorage === "undefined") return;
  const token = initedToken || "unit-test-posthog-key";
  localStorage.setItem(`__ph_opt_in_out_${token}`, JSON.stringify(0));
});
const optIn = mock(() => {
  capturingOptedOut = false;
  if (typeof localStorage === "undefined") return;
  const token = initedToken || "unit-test-posthog-key";
  localStorage.setItem(`__ph_opt_in_out_${token}`, JSON.stringify(1));
});
const hasOptedOut = mock(() => {
  const stored = readStoredOptOut();
  if (stored !== null) return stored;
  return capturingOptedOut;
});
const register = mock(() => {});
const identify = mock(() => {});
const group = mock(() => {});
const capture = mock((event: string) => {
  if (hasOptedOut()) return;
  capturedEvents.push(event);
});

mock.module("posthog-js", () => ({
  default: {
    init,
    opt_out_capturing: optOut,
    opt_in_capturing: optIn,
    has_opted_out_capturing: hasOptedOut,
    register,
    identify,
    group,
    capture,
  },
}));

type OtherDocument = {
  optOutPostHog(): void;
  resetPostHogForTests(): void;
  isPostHogActive(): boolean;
  initPostHog(options?: { pageview?: boolean }): void;
  capturePostHogEvent(
    name: string,
    properties?: Record<string, string | number | boolean | null | undefined>,
  ): void;
};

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
const { capturePostHogEvent, identifyPostHogUser, initPostHog, isPostHogActive, resetPostHogForTests } = await import("../../telemetry/posthog");
// Bun keeps a separate module instance when the specifier query differs. That is the second document.
const otherDocumentSpecifier = "../../telemetry/posthog.ts?document=b";
const otherDocument = (await import(otherDocumentSpecifier)) as OtherDocument;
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

const IDENTITY = {
  email: "ada@example.com",
  name: "Ada",
  orgId: "org-1",
  org: "Analytical Engines",
  roleName: "admin",
};

beforeEach(() => {
  jar.clear();
  capturingOptedOut = false;
  initedToken = "";
  capturedEvents.length = 0;
  if (typeof localStorage !== "undefined") localStorage.removeItem(`__ph_opt_in_out_${TEST_KEY}`);
  resetConsentUiForTests();
  resetPostHogForTests();
  otherDocument.resetPostHogForTests();
  init.mockClear();
  optOut.mockClear();
  optIn.mockClear();
  hasOptedOut.mockClear();
  register.mockClear();
  identify.mockClear();
  group.mockClear();
  capture.mockClear();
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
  expect(tag(html, "cookie-consent-accept")).toContain('data-selected="false"');
  expect(tag(html, "cookie-consent-accept")).not.toContain('role="radio"');
  expect(tag(html, "cookie-consent-reject")).toContain('data-selected="false"');
  expect(html).not.toContain('role="radiogroup"');
  expect(html).not.toContain("aria-checked");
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
  expect(tag(reopened, "cookie-consent-accept")).toContain('data-selected="true"');
  expect(tag(reopened, "cookie-consent-reject")).toContain('data-selected="false"');
  expect(reopened).not.toContain('role="radio"');
  expect(init).toHaveBeenCalledTimes(1);
});

test("a bad cookie asks again", () => {
  document.cookie = "envsync_consent=maybe";
  expect(readConsentChoice()).toBe("invalid");
  const html = render(createElement(CookieConsent));
  expect(html).toContain('data-testid="cookie-consent-shelf"');
  expect(html).toContain('data-consent="unset"');
  expect(tag(html, "cookie-consent-accept")).toContain('data-selected="false"');
  expect(tag(html, "cookie-consent-reject")).toContain('data-selected="false"');
  expect(html).not.toContain('role="radio"');
  initPostHog();
  expect(init).not.toHaveBeenCalled();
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

test("identify and group send nothing after reject", () => {
  identifyPostHogUser("user-1", IDENTITY);
  expect(identify).not.toHaveBeenCalled();
  expect(group).not.toHaveBeenCalled();

  applyCookieChoice("accept");
  expect(identify).toHaveBeenCalledTimes(1);
  expect(identify).toHaveBeenCalledWith("user-1", {
    email: IDENTITY.email,
    name: IDENTITY.name,
    role_name: IDENTITY.roleName,
  });
  expect(group).toHaveBeenCalledTimes(1);
  expect(group).toHaveBeenCalledWith("organization", IDENTITY.orgId, { name: IDENTITY.org });

  identify.mockClear();
  group.mockClear();
  identifyPostHogUser("user-1", IDENTITY);
  expect(identify).toHaveBeenCalledTimes(1);
  expect(group).toHaveBeenCalledTimes(1);

  applyCookieChoice("reject");
  identify.mockClear();
  group.mockClear();
  identifyPostHogUser("user-1", IDENTITY);
  expect(identify).not.toHaveBeenCalled();
  expect(group).not.toHaveBeenCalled();

  applyCookieChoice("accept");
  expect(identify).not.toHaveBeenCalled();
  expect(group).not.toHaveBeenCalled();
  identifyPostHogUser("user-1", IDENTITY);
  expect(identify).toHaveBeenCalledTimes(1);
  expect(group).toHaveBeenCalledTimes(1);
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

test("accept sends the open page and startup init does not", () => {
  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: { location: { href: "https://app.example/projects", pathname: "/projects" } },
  });
  try {
    document.cookie = "envsync_consent=accept";
    initPostHog();
    expect(capture).not.toHaveBeenCalled();

    jar.clear();
    resetPostHogForTests();
    init.mockClear();
    capture.mockClear();
    applyCookieChoice("accept");
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith("$pageview", {
      $current_url: "https://app.example/projects",
      route_to: "/projects",
    });

    capture.mockClear();
    applyCookieChoice("accept");
    expect(capture).not.toHaveBeenCalled();
  } finally {
    if (previousWindow === undefined) delete (globalThis as { window?: Window }).window;
    else globalThis.window = previousWindow;
  }
});

test("reject in a document that never initialized stops the other document", () => {
  const store = new Map<string, string>();
  const listeners = new Map<string, Set<EventListener>>();
  const storage = {
    getItem: (key: string) => (store.has(key) ? store.get(key) ?? null : null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
  const fakeWindow = {
    location: { href: "https://app.example/dashboard", pathname: "/dashboard" },
    addEventListener(type: string, listener: EventListener) {
      const set = listeners.get(type) ?? new Set<EventListener>();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type: string, listener: EventListener) {
      listeners.get(type)?.delete(listener);
    },
    dispatchEvent(event: Event) {
      for (const listener of listeners.get(event.type) ?? []) listener(event);
      return true;
    },
  };
  const previousWindow = globalThis.window;
  const previousStorage = globalThis.localStorage;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: storage });
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: fakeWindow });
  try {
    document.cookie = "envsync_consent=accept";
    initPostHog();
    expect(isPostHogActive()).toBe(true);
    expect(otherDocument.isPostHogActive()).toBe(false);
    expect(init).toHaveBeenCalledTimes(1);

    capturePostHogEvent("product.action", { source: "tab-a" });
    expect(capturedEvents).toEqual(["product.action"]);
    fakeWindow.dispatchEvent(new Event("pagehide"));
    expect(capturedEvents).toContain("$pageleave");

    capturedEvents.length = 0;
    capture.mockClear();
    optOut.mockClear();
    otherDocument.optOutPostHog();

    const storageKey = `__ph_opt_in_out_${TEST_KEY}`;
    expect(localStorage.getItem(storageKey)).toBe("0");
    expect(optOut).not.toHaveBeenCalled();
    expect(init).toHaveBeenCalledTimes(1);
    expect(isPostHogActive()).toBe(true);
    expect(otherDocument.isPostHogActive()).toBe(false);

    capturePostHogEvent("product.action", { source: "tab-a" });
    fakeWindow.dispatchEvent(new Event("pagehide"));
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith("$pageleave");
    expect(capturedEvents).toEqual([]);

    document.cookie = "envsync_consent=reject";
    initPostHog();
    expect(optIn).not.toHaveBeenCalled();
    expect(localStorage.getItem(storageKey)).toBe("0");

    document.cookie = "envsync_consent=accept";
    initPostHog();
    expect(optIn).toHaveBeenCalledTimes(1);
    capture.mockClear();
    capturedEvents.length = 0;
    capturePostHogEvent("product.action", { source: "tab-a" });
    expect(capturedEvents).toEqual(["product.action"]);
    expect(localStorage.getItem(storageKey)).toBe("1");
  } finally {
    if (previousStorage === undefined) delete (globalThis as { localStorage?: Storage }).localStorage;
    else globalThis.localStorage = previousStorage;
    if (previousWindow === undefined) delete (globalThis as { window?: Window }).window;
    else globalThis.window = previousWindow;
  }
});
