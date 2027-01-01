import { expect, test } from "bun:test";

import { dashboardConnectSources, dashboardContentSecurityPolicy } from "./csp.server";

const HTML = '<script src="/assets/app.js"></script><script>window.__ready = true</script>';

function policyFor(env: Record<string, string | undefined>) {
  return dashboardContentSecurityPolicy(HTML, dashboardConnectSources(env));
}

function connectSources(policy: string) {
  const connect = policy.split("; ").find((part) => part.startsWith("connect-src "));
  return connect?.slice("connect-src ".length).split(" ") ?? [];
}

function expectStrict(policy: string) {
  expect(policy).not.toContain("'unsafe-inline'");
  expect(policy).not.toContain("'unsafe-eval'");
  expect(policy).not.toContain("*");
  expect(policy.split("; ").map((part) => part.split(" ")[0])).toEqual([
    "default-src",
    "script-src",
    "style-src",
    "img-src",
    "font-src",
    "connect-src",
    "object-src",
    "base-uri",
    "frame-ancestors",
    "form-action",
  ]);
  expect(policy).toContain("script-src 'self' 'sha256-");
  expect(policy).toContain("style-src 'self'");
  expect(policy).toContain("object-src 'none'");
  expect(policy).toContain("frame-ancestors 'none'");
}

test("dashboard CSP hashes inline scripts and names connect hosts", () => {
  const policy = dashboardContentSecurityPolicy(HTML, ["https://api.envsync.cloud"]);
  expectStrict(policy);
  expect(policy).toContain("connect-src 'self' https://api.envsync.cloud");
});

const app = {
  API_URL: "https://api.envsync.cloud",
  ATRIUM_ISSUER: "https://auth.envsync.cloud",
  DASHBOARD_URL: "https://app.envsync.cloud",
};

test("enabled PostHog and first-party OTel share the collector origin the browser calls", () => {
  const policy = policyFor({
    ...app,
    POSTHOG_KEY: "phc_example",
    POSTHOG_HOST: "https://t.envsync.cloud/ph",
    HYPERDX_URL: "https://obs.envsync.cloud",
    HYPERDX_API_KEY: "ingest_example",
  });
  expectStrict(policy);
  expect(connectSources(policy)).toEqual([
    "'self'",
    "https://api.envsync.cloud",
    "https://auth.envsync.cloud",
    "https://app.envsync.cloud",
    "https://t.envsync.cloud",
  ]);
  expect(policy).not.toContain("obs.envsync.cloud");
});

test("an unset PostHog host still allows the default the page uses", () => {
  // The Worker deploy sets POSTHOG_KEY and HYPERDX_URL, and sets POSTHOG_HOST only when that secret exists.
  // Bun reads the same names from the process environment. Both reach this function.
  const policy = policyFor({
    ...app,
    POSTHOG_KEY: "phc_example",
    HYPERDX_URL: "https://t.envsync.cloud/obs",
    HYPERDX_API_KEY: "ingest_example",
  });
  expectStrict(policy);
  expect(connectSources(policy)).toEqual([
    "'self'",
    "https://api.envsync.cloud",
    "https://auth.envsync.cloud",
    "https://app.envsync.cloud",
    "https://t.envsync.cloud",
  ]);
});

test("custom telemetry hosts are the only extra origins", () => {
  const sources = dashboardConnectSources({
    ...app,
    POSTHOG_KEY: "phc_example",
    POSTHOG_HOST: "https://eu.i.posthog.com",
    VITE_POSTHOG_HOST: "https://t.envsync.cloud/ph",
    OTEL_ENDPOINT: "http://localhost:4318",
  });
  expect(sources).toEqual([
    "https://api.envsync.cloud",
    "https://auth.envsync.cloud",
    "https://app.envsync.cloud",
    "https://eu.i.posthog.com",
    "http://localhost:4318",
  ]);
});

test("disabled or unconfigured telemetry adds no origin", () => {
  expect(dashboardConnectSources(app)).toEqual([
    "https://api.envsync.cloud",
    "https://auth.envsync.cloud",
    "https://app.envsync.cloud",
  ]);
  expect(
    dashboardConnectSources({
      ...app,
      POSTHOG_HOST: "https://t.envsync.cloud/ph",
    }),
  ).not.toContain("https://t.envsync.cloud");
  expect(
    dashboardConnectSources({
      ...app,
      POSTHOG_KEY: "phc_example",
      POSTHOG_HOST: "https://t.envsync.cloud/ph",
      POSTHOG_DISABLED: "true",
      HYPERDX_URL: "https://t.envsync.cloud/obs",
      HYPERDX_DISABLED: "true",
    }),
  ).not.toContain("https://t.envsync.cloud");
  expect(
    dashboardConnectSources({
      ...app,
      VITE_OTEL_ENDPOINT: "https://obs.envsync.cloud/v1/traces",
      VITE_OTEL_SDK_DISABLED: "true",
    }),
  ).not.toContain("https://t.envsync.cloud");
});

test("an OTel URL without an ingest key is still an origin the browser calls", () => {
  expect(
    dashboardConnectSources({
      ...app,
      VITE_HYPERDX_URL: "https://obs.envsync.cloud/v1/traces",
    }),
  ).toContain("https://t.envsync.cloud");
});

test("a self-hosted collector stays on its own origin", () => {
  expect(
    dashboardConnectSources({
      API_URL: "http://api.localhost:4000",
      ATRIUM_PUBLIC_URL: "http://auth.localhost:8080",
      DASHBOARD_URL: "http://app.localhost:8001",
      HYPERDX_URL: "http://otel.internal:4318",
    }),
  ).toEqual([
    "http://api.localhost:4000",
    "http://auth.localhost:8080",
    "http://app.localhost:8001",
    "http://otel.internal:4318",
  ]);
});

test("a wildcard or unparseable host is left out", () => {
  expect(
    dashboardConnectSources({
      API_URL: "https://*.envsync.cloud",
      ATRIUM_ISSUER: "not a url",
      POSTHOG_KEY: "phc_example",
      POSTHOG_HOST: "https://*.posthog.com",
      HYPERDX_URL: "otel.internal",
    }),
  ).toEqual([]);
});
