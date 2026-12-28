import { describe, expect, test } from "bun:test";

import { isFeatureFlagEnabled } from "@/lib/feature-flags";

import { loadAgentWorkspace, shouldFetchTokenVaultSettings } from "./load-workspace";

const liveOff = {
  flags: { agentic_vault: { enabled: false, defaulted: false } },
  degraded: false,
};
const liveOn = {
  flags: { agentic_vault: { enabled: true, defaulted: false } },
  degraded: false,
};
const degraded = { flags: {}, degraded: true };

describe("shouldFetchTokenVaultSettings", () => {
  test("is false when agentic_vault is missing", () => {
    expect(shouldFetchTokenVaultSettings({ features: [] }, liveOn)).toBe(false);
  });

  test("is false when live snapshot disables agentic_vault", () => {
    expect(shouldFetchTokenVaultSettings({ features: ["agentic_vault"] }, liveOff)).toBe(false);
  });

  test("falls back to whoami when the snapshot is degraded", () => {
    expect(shouldFetchTokenVaultSettings({ features: ["agentic_vault"] }, degraded)).toBe(true);
    expect(shouldFetchTokenVaultSettings({ features: [] }, degraded)).toBe(false);
  });
});

describe("loadAgentWorkspace", () => {
  test("does not request settings when agentic_vault is missing", async () => {
    let fetched = false;
    const vaultFlagEnabled = shouldFetchTokenVaultSettings({ features: [] }, liveOn);
    const result = await loadAgentWorkspace({
      vaultFlagEnabled,
      getSettings: async () => {
        fetched = true;
        return { org_enabled: true };
      },
      listRequests: async () => {
        fetched = true;
        return { items: [] };
      },
    });
    expect(vaultFlagEnabled).toBe(false);
    expect(fetched).toBe(false);
    expect(result).toEqual({
      status: "ready",
      settings: null,
      requests: [],
      enabled: false,
    });
  });

  test("does not request settings when live snapshot disables agentic_vault", async () => {
    let fetched = false;
    const user = { features: ["agentic_vault"] };
    const vaultFlagEnabled = shouldFetchTokenVaultSettings(user, liveOff);
    const result = await loadAgentWorkspace({
      vaultFlagEnabled,
      getSettings: async () => {
        fetched = true;
        return { org_enabled: true };
      },
      listRequests: async () => {
        fetched = true;
        return { items: [] };
      },
    });
    expect(isFeatureFlagEnabled("agentic_vault", liveOff, user)).toBe(false);
    expect(vaultFlagEnabled).toBe(false);
    expect(fetched).toBe(false);
    expect(result.enabled).toBe(false);
    expect(result.status).toBe("ready");
  });

  test("waits for the live snapshot before fetching", async () => {
    let fetched = false;
    const result = await loadAgentWorkspace({
      pending: true,
      vaultFlagEnabled: true,
      getSettings: async () => {
        fetched = true;
        return { org_enabled: true };
      },
      listRequests: async () => {
        fetched = true;
        return { items: [] };
      },
    });
    expect(fetched).toBe(false);
    expect(result).toEqual({ status: "pending" });
  });

  test("fetches settings when the snapshot is degraded and the org is entitled", async () => {
    const vaultFlagEnabled = shouldFetchTokenVaultSettings({ features: ["agentic_vault"] }, degraded);
    const result = await loadAgentWorkspace({
      vaultFlagEnabled,
      getSettings: async () => ({ org_enabled: false }),
      listRequests: async () => ({ items: [{ reference: "should-not-load" } as never] }),
    });
    expect(vaultFlagEnabled).toBe(true);
    expect(result).toEqual({
      status: "ready",
      settings: { org_enabled: false },
      requests: [],
      enabled: false,
    });
  });

  test("fetches settings and requests when entitled and live on", async () => {
    const items = [{ reference: "r1" }] as never;
    const vaultFlagEnabled = shouldFetchTokenVaultSettings({ features: ["agentic_vault"] }, liveOn);
    const result = await loadAgentWorkspace({
      vaultFlagEnabled,
      getSettings: async () => ({ org_enabled: true }),
      listRequests: async () => ({ items }),
    });
    expect(vaultFlagEnabled).toBe(true);
    expect(result).toEqual({
      status: "ready",
      settings: { org_enabled: true },
      requests: items,
      enabled: true,
    });
  });
});
