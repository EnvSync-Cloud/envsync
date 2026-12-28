import { describe, expect, test } from "bun:test";

import {
  PREFERENCE_SECTIONS,
  availablePreferenceSections,
  hasAvailablePreferenceSections,
  preferenceRouteAnyFlags,
} from "./preference-sections";

const liveOff = {
  flags: { agentic_vault: { enabled: false, defaulted: false } },
  degraded: false,
};
const liveOn = {
  flags: { agentic_vault: { enabled: true, defaulted: false } },
  degraded: false,
};

describe("preference sections catalog", () => {
  test("Token Vault and Approval Policy are the current sections, both agentic_vault", () => {
    expect(PREFERENCE_SECTIONS.map((section) => section.id)).toEqual([
      "token-vault",
      "approval-policy",
    ]);
    expect(PREFERENCE_SECTIONS.every((section) => section.requiredFlag === "agentic_vault")).toBe(
      true,
    );
  });

  test("count is 0 when agentic_vault is off, so Preferences stays hidden", () => {
    expect(availablePreferenceSections({ features: [] })).toEqual([]);
    expect(hasAvailablePreferenceSections({ features: [] })).toBe(false);
    expect(hasAvailablePreferenceSections({ features: ["agentic_vault"] }, liveOff)).toBe(false);
    expect(preferenceRouteAnyFlags()).toEqual(["agentic_vault"]);
  });

  test("count is 2 when agentic_vault is entitled", () => {
    const user = { features: ["agentic_vault"] };
    expect(availablePreferenceSections(user).map((section) => section.id)).toEqual([
      "token-vault",
      "approval-policy",
    ]);
    expect(hasAvailablePreferenceSections(user)).toBe(true);
    expect(hasAvailablePreferenceSections(user, liveOn)).toBe(true);
  });

  test("a later flag-linked section reopens Preferences without changing the helper", () => {
    const catalog = [
      ...PREFERENCE_SECTIONS,
      { id: "future-pref", requiredFlag: "mcp_server" },
    ];
    expect(hasAvailablePreferenceSections({ features: [] }, undefined, catalog)).toBe(false);
    expect(
      hasAvailablePreferenceSections({ features: ["mcp_server"] }, undefined, catalog),
    ).toBe(true);
    expect(preferenceRouteAnyFlags(catalog)).toEqual(["agentic_vault", "mcp_server"]);
  });

  test("an ungated future section keeps Preferences available", () => {
    const catalog = [...PREFERENCE_SECTIONS, { id: "always-on" }];
    expect(hasAvailablePreferenceSections({ features: [] }, undefined, catalog)).toBe(true);
    expect(preferenceRouteAnyFlags(catalog)).toBeUndefined();
  });
});
