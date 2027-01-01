import { afterEach, expect, test } from "bun:test";

import { readRuntimeConfig } from "./runtime-config";

const checkedIn = {
  apiBaseUrl: "http://api.lvh.me:4000",
  appBaseUrl: "http://app.lvh.me:8001",
  authBaseUrl: "http://auth.lvh.me:8080",
  webClientId: "envsync-web",
  apiDocsUrl: "https://docs.envsync.cloud/api",
  docsUrl: "https://docs.envsync.cloud",
  contactHref: "mailto:team@envsync.cloud",
};

const previous = {
  window: (globalThis as { window?: unknown }).window,
  location: globalThis.location,
};

function onHost(hostname: string) {
  const location = {
    protocol: "http:",
    hostname,
    port: "8002",
    origin: `http://${hostname}:8002`,
    href: `http://${hostname}:8002/`,
  };
  Object.assign(globalThis, {
    window: { location, __ENVSYNC_RUNTIME_CONFIG__: checkedIn },
    location,
  });
}

afterEach(() => {
  Object.assign(globalThis, previous);
});

test("bare lvh.me keeps the checked-in local ports", () => {
  onHost("lvh.me");
  const config = readRuntimeConfig();
  expect(config.apiBaseUrl).toBe("http://api.lvh.me:4000");
  expect(config.authBaseUrl).toBe("http://auth.lvh.me:8080");
  expect(config.appBaseUrl).toBe("http://app.lvh.me:8001");
});

test("landing.lvh.me keeps the checked-in local ports", () => {
  onHost("landing.lvh.me");
  expect(readRuntimeConfig().apiBaseUrl).toBe("http://api.lvh.me:4000");
  expect(readRuntimeConfig().authBaseUrl).toBe("http://auth.lvh.me:8080");
});

test("a public host does not keep a local API address", () => {
  onHost("www.envsync.cloud");
  const config = readRuntimeConfig();
  expect(config.apiBaseUrl).toBe("http://api.www.envsync.cloud:8002");
  expect(config.apiBaseUrl).not.toBe(checkedIn.apiBaseUrl);
});
