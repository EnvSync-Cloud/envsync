import { expect, test } from "bun:test";

import { hostedRuntimeConfig, runtimeConfigScript } from "@/lib/hosted-runtime-config";

test("every hosted address follows from the API origin", () => {
  const config = hostedRuntimeConfig({ VITE_API_BASE_URL: "https://api.envsync.cloud/" });
  expect(config).toMatchObject({
    apiBaseUrl: "https://api.envsync.cloud",
    appBaseUrl: "https://app.envsync.cloud",
    authBaseUrl: "https://auth.envsync.cloud",
    otelEndpoint: "https://t.envsync.cloud/obs",
  });
});

test("a local or missing API keeps the checked-in config", () => {
  expect(hostedRuntimeConfig({})).toBeNull();
  expect(hostedRuntimeConfig({ VITE_API_BASE_URL: "http://api.lvh.me:4000" })).toBeNull();
  expect(hostedRuntimeConfig({ VITE_API_BASE_URL: "http://lvh.me:4000" })).toBeNull();
  expect(hostedRuntimeConfig({ VITE_API_BASE_URL: "http://landing.lvh.me:8002" })).toBeNull();
  expect(hostedRuntimeConfig({ VITE_API_BASE_URL: "http://api.localhost:4000" })).toBeNull();
});

test("the file has the shape the self-host smoke test parses", () => {
  const script = runtimeConfigScript({ apiBaseUrl: "https://api.example.com" });
  const json = script.match(/^window\.__ENVSYNC_RUNTIME_CONFIG__ = ([\s\S]+);\n$/)?.[1];
  expect(JSON.parse(json ?? "")).toEqual({ apiBaseUrl: "https://api.example.com" });
});
