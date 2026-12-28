import { describe, expect, test } from "bun:test";

import { hasEntitledFeature, isEntitlementFlag } from "./entitlements";

describe("hasEntitledFeature", () => {
  test("allows routes with no required feature", () => {
    expect(hasEntitledFeature({ features: [] }, undefined)).toBe(true);
    expect(hasEntitledFeature(null, undefined)).toBe(true);
  });

  test("requires the catalog key on the session", () => {
    expect(hasEntitledFeature({ features: ["saml"] }, "integrations")).toBe(false);
    expect(hasEntitledFeature({ features: ["integrations"] }, "integrations")).toBe(true);
  });

  test("SKU flags are entitlement-backed", () => {
    expect(isEntitlementFlag("mcp_server")).toBe(true);
    expect(isEntitlementFlag("agent_chat")).toBe(true);
    expect(isEntitlementFlag("product_tour")).toBe(false);
  });
});
