import { describe, expect, test } from "bun:test";

import {
  CONTROL_FLAG_IDS,
  FEATURE_CATALOG,
  HOSTED_CONTROL_FLAG_NOTE,
  SELFHOST_CONTROL_FLAG_NOTE,
  controlFlagBadgeLabel,
  isControlFlagId,
  resolveFeatureSource,
} from "../src/lib/license-catalog";

describe("enterprise license catalog", () => {
  test("lists the four control flags and labels oidc as workload OIDC", () => {
    expect(CONTROL_FLAG_IDS).toEqual(["agentic_vault", "agent_chat", "mcp_server", "project_integrations"]);
    for (const id of CONTROL_FLAG_IDS) {
      expect(FEATURE_CATALOG.some((item) => item.id === id && item.kind === "control")).toBe(true);
      expect(isControlFlagId(id)).toBe(true);
    }
    expect(FEATURE_CATALOG.find((item) => item.id === "oidc")?.label).toBe("Workload OIDC");
    expect(FEATURE_CATALOG.find((item) => item.id === "oidc")?.label).not.toMatch(/SSO/);
    expect(HOSTED_CONTROL_FLAG_NOTE).toMatch(/overlays/);
    expect(HOSTED_CONTROL_FLAG_NOTE).toMatch(/not granted by the Enterprise plan name/i);
    expect(SELFHOST_CONTROL_FLAG_NOTE).toMatch(/Self-host Enterprise certificates include/);
  });

  test("control flags in overlay or features resolve as overlay, not plan", () => {
    expect(resolveFeatureSource("agentic_vault", undefined, ["agentic_vault"], [], {}, "control")).toBe("overlay");
    expect(resolveFeatureSource("agent_chat", undefined, [], ["agent_chat"], {}, "control")).toBe("overlay");
    expect(resolveFeatureSource("mcp_server", undefined, [], [], {}, "control")).toBe("off");
    expect(resolveFeatureSource("oidc", undefined, ["oidc"], [], {}, "sku")).toBe("preview");
    expect(resolveFeatureSource("kms", undefined, [], ["kms"], {}, "sku")).toBe("plan");
  });

  test("control flag badges distinguish hosted overlays from self-host includes", () => {
    expect(controlFlagBadgeLabel("overlay", true)).toBe("Overlay");
    expect(controlFlagBadgeLabel("overlay", false)).toBe("Included");
    expect(controlFlagBadgeLabel("off", true)).toBe("Off");
    expect(controlFlagBadgeLabel("off", false)).toBe("Off");
  });
});
