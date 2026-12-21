import { describe, expect, test } from "bun:test";

import { isFeatureFlagEnabled, isGatedRouteAllowed } from "./feature-flags";

describe("isFeatureFlagEnabled", () => {
  test("missing flag allows the route", () => {
    expect(isFeatureFlagEnabled(undefined, undefined, { features: [] })).toBe(true);
  });

  test("live explicit off hides the surface", () => {
    expect(
      isFeatureFlagEnabled(
        "mcp_server",
        { flags: { mcp_server: { enabled: false, defaulted: false } }, degraded: false },
        { features: ["mcp_server"] },
      ),
    ).toBe(false);
  });

  test("degraded Flagsmith falls back to whoami entitlements", () => {
    expect(
      isFeatureFlagEnabled(
        "mcp_server",
        { flags: { mcp_server: { enabled: false, defaulted: true } }, degraded: true },
        { features: ["mcp_server"] },
      ),
    ).toBe(true);
    expect(
      isFeatureFlagEnabled(
        "mcp_server",
        { flags: {}, degraded: true },
        { features: [] },
      ),
    ).toBe(false);
  });
});

describe("isGatedRouteAllowed", () => {
  test("requires both the plan feature and the live flag", () => {
    const flags = { flags: { project_integrations: { enabled: true, defaulted: false } }, degraded: false };
    expect(
      isGatedRouteAllowed({
        feature: "integrations",
        flag: "project_integrations",
        user: { features: ["integrations"] },
        flags,
      }),
    ).toBe(true);
    expect(
      isGatedRouteAllowed({
        feature: "integrations",
        flag: "project_integrations",
        user: { features: [] },
        flags,
      }),
    ).toBe(false);
    expect(
      isGatedRouteAllowed({
        feature: "integrations",
        flag: "project_integrations",
        user: { features: ["integrations"] },
        flags: { flags: { project_integrations: { enabled: false, defaulted: false } }, degraded: false },
      }),
    ).toBe(false);
  });
});
