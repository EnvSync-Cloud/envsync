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

  test("live on still requires the same-key entitlement for SKU flags", () => {
    const liveOn = { flags: { mcp_server: { enabled: true, defaulted: false } }, degraded: false };
    expect(isFeatureFlagEnabled("mcp_server", liveOn, { features: ["mcp_server"] })).toBe(true);
    expect(isFeatureFlagEnabled("mcp_server", liveOn, { features: [] })).toBe(false);
  });

  test("live on for a non-SKU flag does not require a whoami entitlement", () => {
    expect(
      isFeatureFlagEnabled(
        "product_tour",
        { flags: { product_tour: { enabled: true, defaulted: false } }, degraded: false },
        { features: [] },
      ),
    ).toBe(true);
  });
});

describe("isGatedRouteAllowed", () => {
  test("anyFlags allows the route when at least one linked flag is on", () => {
    expect(
      isGatedRouteAllowed({
        anyFlags: ["agentic_vault"],
        user: { features: [] },
      }),
    ).toBe(false);
    expect(
      isGatedRouteAllowed({
        anyFlags: ["agentic_vault"],
        user: { features: ["agentic_vault"] },
      }),
    ).toBe(true);
    expect(
      isGatedRouteAllowed({
        anyFlags: ["agentic_vault", "mcp_server"],
        user: { features: ["mcp_server"] },
      }),
    ).toBe(true);
    expect(
      isGatedRouteAllowed({
        anyFlags: [],
        user: { features: ["agentic_vault"] },
      }),
    ).toBe(false);
    expect(
      isGatedRouteAllowed({
        anyFlags: ["agentic_vault"],
        user: { features: ["agentic_vault"] },
        flags: { flags: { agentic_vault: { enabled: false, defaulted: false } }, degraded: false },
      }),
    ).toBe(false);
  });

  test("requires both the plan feature and the live flag", () => {
    const flags = { flags: { project_integrations: { enabled: true, defaulted: false } }, degraded: false };
    expect(
      isGatedRouteAllowed({
        feature: "integrations",
        flag: "project_integrations",
        user: { features: ["integrations", "project_integrations"] },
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
        flags,
      }),
    ).toBe(false);
    expect(
      isGatedRouteAllowed({
        feature: "integrations",
        flag: "project_integrations",
        user: { features: ["integrations", "project_integrations"] },
        flags: { flags: { project_integrations: { enabled: false, defaulted: false } }, degraded: false },
      }),
    ).toBe(false);
  });
});
