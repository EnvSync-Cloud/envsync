import { beforeEach, describe, expect, test } from "bun:test";

import {
  AGENT_ACCESS_NAV_ITEMS,
  PRODUCTS,
  agentAccessHomeHref,
  clearLastProjectId,
  getAppIdFromPath,
  getShellContext,
  isProjectPitPath,
  lastProjectStorageKey,
  productHomeHref,
  secretsHomeHref,
  visibleProducts,
  writeLastProjectId,
} from "./shell-context";

const memory = new Map<string, string>();
const memoryStorage = {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => {
    memory.set(key, value);
  },
  removeItem: (key: string) => {
    memory.delete(key);
  },
  clear: () => {
    memory.clear();
  },
  key: (index: number) => [...memory.keys()][index] ?? null,
  get length() {
    return memory.size;
  },
};

Object.defineProperty(globalThis, "localStorage", {
  value: memoryStorage,
  configurable: true,
});

beforeEach(() => {
  memory.clear();
});

describe("shell context", () => {
  test("reads project ids from canonical and legacy paths", () => {
    expect(getAppIdFromPath("/projects/app-1/secrets")).toBe("app-1");
    expect(getAppIdFromPath("/projects/create")).toBeNull();
    expect(getAppIdFromPath("/projects/rotation")).toBeNull();
    expect(getAppIdFromPath("/projects/dynamic-secrets")).toBeNull();
    expect(getAppIdFromPath("/applications/app-2/access")).toBe("app-2");
    expect(getAppIdFromPath("/applications/pit/app-3")).toBe("app-3");
    expect(getAppIdFromPath("/applications/create")).toBeNull();
  });

  test("maps routes onto products", () => {
    expect(getShellContext("/projects/app-1").product).toBe("secrets");
    expect(getShellContext("/dashboard").product).toBe("secrets");
    expect(getShellContext("/projects/rotation")).toEqual({
      product: "secrets",
      appId: null,
      isProjectRoute: false,
    });
    expect(getShellContext("/projects/dynamic-secrets")).toEqual({
      product: "secrets",
      appId: null,
      isProjectRoute: false,
    });
    expect(getShellContext("/org/certificates").product).toBe("organization");
    expect(getShellContext("/gpgkeys").product).toBe("organization");
    expect(getShellContext("/org/users").product).toBe("organization");
    expect(getShellContext("/organisation/license").product).toBe("organization");
    expect(getShellContext("/organisation").product).toBe("organization");
    expect(getShellContext("/org/agent-access").product).toBe("agent-access");
    expect(getShellContext("/org/agent-access/prod").product).toBe("agent-access");
    expect(getShellContext("/org/mcp-agents").product).toBe("agent-access");
    expect(getShellContext("/org/ai-providers").product).toBe("agent-access");
    expect(getShellContext("/agent").product).toBe("agent-access");
    expect(getShellContext("/org/agent-workspace").product).toBe("agent-access");
    expect(getShellContext("/org/agent-vault").product).toBe("agent-access");
  });

  test("orders Secret Management, Agent Access, then Organization", () => {
    expect(PRODUCTS.map((item) => item.id)).toEqual(["secrets", "agent-access", "organization"]);
    expect(PRODUCTS.map((item) => item.name)).toEqual([
      "Secret Management",
      "Agent Access",
      "Organization",
    ]);
  });

  test("does not treat /organisation as /org prefix bleed", () => {
    expect(getShellContext("/organisation").product).toBe("organization");
    expect(getAppIdFromPath("/organisation")).toBeNull();
  });

  test("detects project recovery paths", () => {
    expect(isProjectPitPath("/projects/app-1/pit")).toBe(true);
    expect(isProjectPitPath("/projects/app-1/pit/secrets")).toBe(true);
    expect(isProjectPitPath("/applications/pit/app-1")).toBe(true);
    expect(isProjectPitPath("/projects/app-1/secrets")).toBe(false);
  });

  test("keeps organization and certificate product homes stable", () => {
    expect(productHomeHref("organization")).toBe("/org/access");
  });

  test("orders Agent Access as Access Groups, MCP Agents, Threads, AI Providers, Workspace", () => {
    expect(AGENT_ACCESS_NAV_ITEMS.map((item) => item.id)).toEqual([
      "agent-vault",
      "mcp-agents",
      "byok-agent",
      "ai-gateway",
      "agent-workspace",
    ]);
    expect(AGENT_ACCESS_NAV_ITEMS.map((item) => item.href)).toEqual([
      "/org/agent-access",
      "/org/mcp-agents",
      "/agent",
      "/org/ai-providers",
      "/org/agent-workspace",
    ]);
  });

  test("sends Agent Access to the first allowed nav item", () => {
    expect(productHomeHref("agent-access")).toBe("/org/agent-access");
    expect(agentAccessHomeHref(["agent-vault", "byok-agent"])).toBe("/org/agent-access");
    expect(productHomeHref("agent-access", [], null, ["mcp-agents", "byok-agent"])).toBe(
      "/org/mcp-agents",
    );
    expect(productHomeHref("agent-access", [], null, ["byok-agent"])).toBe("/agent");
    expect(productHomeHref("agent-access", [], null, ["ai-gateway"])).toBe("/org/ai-providers");
    expect(productHomeHref("agent-access", [], null, ["agent-workspace"])).toBe(
      "/org/agent-workspace",
    );
  });

  test("hides Agent Access from the switcher when no items are allowed", () => {
    expect(visibleProducts([]).map((item) => item.id)).toEqual(["secrets", "organization"]);
    expect(visibleProducts(["byok-agent"]).map((item) => item.id)).toEqual([
      "secrets",
      "agent-access",
      "organization",
    ]);
    expect(visibleProducts([], "agent-access").map((item) => item.id)).toEqual([
      "secrets",
      "organization",
    ]);
  });

  test("only reuses a last project when it belongs to the current org allowlist", () => {
    writeLastProjectId("org-a", "app-a");
    writeLastProjectId("org-b", "app-b");

    expect(secretsHomeHref([], "org-a")).toBe("/projects");
    expect(secretsHomeHref(["app-a"], "org-a")).toBe("/projects/app-a");
    expect(secretsHomeHref(["app-other"], "org-a")).toBe("/projects");
    expect(secretsHomeHref(["app-b"], "org-b")).toBe("/projects/app-b");
    expect(productHomeHref("secrets", ["app-a"], "org-b")).toBe("/projects");
    expect(lastProjectStorageKey("org-a")).toBe("envsync-last-project-id:org-a");

    clearLastProjectId("org-a");
    expect(secretsHomeHref(["app-a"], "org-a")).toBe("/projects");
    expect(secretsHomeHref(["app-b"], "org-b")).toBe("/projects/app-b");
  });
});

