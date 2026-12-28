import { describe, expect, test } from "bun:test";
import { Bot, MessageSquare, SlidersHorizontal } from "lucide-react";

import {
  allowedAgentAccessItemIds,
  filterNavItemsByLiveFlags,
  isNavItemAllowedBySnapshot,
} from "./nav-feature-flags";

const liveChatOff = {
  flags: { agent_chat: { enabled: false, defaulted: false } },
  degraded: false,
};
const liveChatOn = {
  flags: { agent_chat: { enabled: true, defaulted: false } },
  degraded: false,
};
const liveVaultOff = {
  flags: { agentic_vault: { enabled: false, defaulted: false } },
  degraded: false,
};
const liveVaultOn = {
  flags: { agentic_vault: { enabled: true, defaulted: false } },
  degraded: false,
};
const liveMcpOff = {
  flags: { mcp_server: { enabled: false, defaulted: false } },
  degraded: false,
};
const liveMcpOn = {
  flags: { mcp_server: { enabled: true, defaulted: false } },
  degraded: false,
};
const degraded = { flags: {}, degraded: true };

const admin = {
  features: ["agent_chat", "agentic_vault", "mcp_server"],
  role: { is_admin: true, is_master: false },
};
const viewer = {
  features: ["agent_chat", "agentic_vault", "mcp_server"],
  role: { is_admin: false, is_master: false },
};

describe("isNavItemAllowedBySnapshot", () => {
  test("hides Agent chat when agent_chat is live off", () => {
    expect(isNavItemAllowedBySnapshot("byok-agent", admin, liveChatOff)).toBe(false);
    expect(isNavItemAllowedBySnapshot("byok-agent", admin, liveChatOn)).toBe(true);
    expect(isNavItemAllowedBySnapshot("ai-gateway", admin, liveChatOff)).toBe(false);
    expect(isNavItemAllowedBySnapshot("ai-gateway", admin, liveChatOn)).toBe(true);
  });

  test("falls back to whoami entitlements when the snapshot is degraded", () => {
    expect(isNavItemAllowedBySnapshot("byok-agent", admin, degraded)).toBe(true);
    expect(isNavItemAllowedBySnapshot("byok-agent", { features: [] }, degraded)).toBe(false);
    expect(isNavItemAllowedBySnapshot("preferences", admin, degraded)).toBe(true);
    expect(isNavItemAllowedBySnapshot("preferences", { ...admin, features: [] }, degraded)).toBe(
      false,
    );
  });

  test("hides Preferences when agentic_vault is live off, even for admins", () => {
    expect(isNavItemAllowedBySnapshot("preferences", admin, liveVaultOff)).toBe(false);
    expect(isNavItemAllowedBySnapshot("preferences", admin, liveVaultOn)).toBe(true);
  });

  test("keeps Preferences admin-only when the flag is on", () => {
    expect(isNavItemAllowedBySnapshot("preferences", viewer, liveVaultOn)).toBe(false);
    expect(isNavItemAllowedBySnapshot("preferences", admin, liveVaultOn)).toBe(true);
  });

  test("hides Agent Access when agentic_vault is live off", () => {
    expect(isNavItemAllowedBySnapshot("agent-vault", admin, liveVaultOff)).toBe(false);
    expect(isNavItemAllowedBySnapshot("agent-vault", admin, liveVaultOn)).toBe(true);
    expect(isNavItemAllowedBySnapshot("agent-vault", viewer, liveVaultOn)).toBe(false);
  });

  test("hides MCP Agents when mcp_server is live off", () => {
    expect(isNavItemAllowedBySnapshot("mcp-agents", admin, liveMcpOff)).toBe(false);
    expect(isNavItemAllowedBySnapshot("mcp-agents", admin, liveMcpOn)).toBe(true);
    expect(isNavItemAllowedBySnapshot("mcp-agents", viewer, liveMcpOn)).toBe(true);
  });

  test("leaves ungated items unchanged", () => {
    expect(isNavItemAllowedBySnapshot("agent-workspace", admin, liveChatOff)).toBe(true);
    expect(isNavItemAllowedBySnapshot("dashboard", viewer, liveVaultOff)).toBe(true);
  });
});

describe("allowedAgentAccessItemIds", () => {
  test("keeps Agent Access items in sidebar order and drops live-off flags", () => {
    expect(
      allowedAgentAccessItemIds(
        ["agent-vault", "mcp-agents", "byok-agent", "ai-gateway", "agent-workspace"],
        admin,
        {
          flags: {
            agentic_vault: { enabled: true, defaulted: false },
            mcp_server: { enabled: false, defaulted: false },
            agent_chat: { enabled: true, defaulted: false },
          },
          degraded: false,
        },
      ),
    ).toEqual(["agent-vault", "byok-agent", "ai-gateway", "agent-workspace"]);
  });

  test("returns an empty list when no Agent Access items are in scope", () => {
    expect(allowedAgentAccessItemIds(["dashboard", "users"], admin, liveMcpOn)).toEqual([]);
  });
});

describe("filterNavItemsByLiveFlags", () => {
  const items = [
    { id: "byok-agent", name: "Agent", href: "/agent", icon: MessageSquare },
    { id: "agent-workspace", name: "Workspace", href: "/org/agent-workspace", icon: Bot },
    { id: "preferences", name: "Preferences", href: "/org/preferences", icon: SlidersHorizontal },
  ];

  test("drops Agent chat and Preferences when their live flags are off", () => {
    const filtered = filterNavItemsByLiveFlags(items, admin, {
      flags: {
        agent_chat: { enabled: false, defaulted: false },
        agentic_vault: { enabled: false, defaulted: false },
      },
      degraded: false,
    });
    expect(filtered.map((item) => item.id)).toEqual(["agent-workspace"]);
  });
});
