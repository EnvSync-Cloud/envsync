import { describe, expect, test } from "bun:test";

import { getWebNavItems, getWebRoutes } from "./load-modules";
import { coreWebModules } from "./core-modules";

describe("core web routes", () => {
  test("registers canonical project and org routes", () => {
    const routes = getWebRoutes(coreWebModules);
    const paths = routes.map((route) => route.path);

    expect(paths).toContain("projects");
    expect(paths).toContain("projects/:appId");
    expect(paths).toContain("projects/:appId/pit");
    expect(paths).toContain("projects/:appId/approvals");
    expect(paths).toContain("projects/:appId/environments");
    expect(paths).toContain("org/access");
    expect(paths).toContain("org/access/:tab");
    expect(paths).toContain("projects/:appId/settings");
    expect(paths).toContain("projects/:appId/settings/service-tokens");
    expect(paths).toContain("org/certificates");
    expect(paths).toContain("org");
    expect(paths).toContain("/onboard/complete");
  });

  test("keeps legacy paths as redirects", () => {
    const routes = getWebRoutes(coreWebModules);
    const redirect = (path: string) => routes.find((route) => route.path === path)?.redirectTo;

    expect(redirect("applications")).toBe("/projects");
    expect(redirect("applications/:appId")).toBe("/projects/:appId");
    expect(redirect("users")).toBe("/org/access/users");
    expect(redirect("teams")).toBe("/org/access/teams");
    expect(redirect("roles")).toBe("/org/access/roles");
    expect(redirect("org/users")).toBe("/org/access/users");
    expect(redirect("certificates")).toBe("/org/certificates");
    expect(redirect("webhooks")).toBe("/org/webhooks");
    expect(redirect("change-requests")).toBe("/org/change-requests");
    expect(redirect("projects/:appId/change-requests")).toBe("/projects/:appId/approvals");
    expect(redirect("applications/:appId/integrations")).toBe("/projects/:appId/integrations");
    expect(
      routes
        .filter((route) => route.path?.startsWith("organisation/"))
        .every((route) => !route.redirectTo),
    ).toBe(true);
  });

  test("exposes Users, Teams, and Roles as organization Access items", () => {
    const items = getWebNavItems(coreWebModules);
    expect(items.some((item) => item.id === "users" && item.href === "/org/access/users")).toBe(true);
    expect(items.some((item) => item.id === "teams" && item.href === "/org/access/teams")).toBe(true);
    expect(items.some((item) => item.id === "roles" && item.href === "/org/access/roles")).toBe(true);
    expect(items.some((item) => item.id === "access")).toBe(false);
    expect(items.every((item) => !item.href.startsWith("/applications"))).toBe(true);
    expect(items.every((item) => item.href !== "/org/users" && item.href !== "/users")).toBe(true);
  });

  test("omits the feature flags page and keeps the other Admin items", () => {
    const routes = getWebRoutes(coreWebModules);
    expect(routes.some((route) => route.id === "org-feature-flags" || route.path === "org/feature-flags")).toBe(false);
    expect(routes.some((route) => route.id === "not-found" && route.path === "*")).toBe(true);

    const admin = coreWebModules.flatMap((module) => module.navGroups).find((group) => group.label === "Admin");
    expect(admin?.items.map((item) => item.id)).toEqual(["audit", "settings", "organisation", "preferences"]);
    expect(admin?.items.some((item) => item.name === "Feature flags" || item.id === "feature-flags")).toBe(false);

    const scopeIds = coreWebModules.flatMap((module) => Object.keys(module.scopeRules ?? {}));
    expect(scopeIds).not.toContain("feature-flags");
    expect(scopeIds).not.toContain("org-feature-flags");
  });

  test("lists GPG Keys with Certificates, not under Organization", () => {
    const groups = coreWebModules.flatMap((module) => module.navGroups);
    const certificateGroup = groups.find((group) => group.label === "Certificates");
    const orgGroup = groups.find((group) => group.label === "Admin");
    const securityGroup = groups.find((group) => group.label === "Security");

    expect(certificateGroup?.items.map((item) => item.id)).toEqual(["certificates", "gpgkeys"]);
    expect(orgGroup?.items.map((item) => item.id)).not.toContain("gpgkeys");
    expect(securityGroup?.items.map((item) => item.id)).toEqual(["apikeys"]);
  });

  test("gates the Agent chat sub-menu independently of Workspace", () => {
    const routes = getWebRoutes(coreWebModules);
    const agent = routes.find((route) => route.id === "byok-agent");
    const workspace = routes.find((route) => route.id === "org-agent-workspace");
    const groups = coreWebModules.flatMap((module) => module.navGroups);
    const agents = groups.find((group) => group.label === "Agents");
    const scopes = coreWebModules[0]?.scopeRules ?? {};

    expect(agent?.requiredFlag).toBe("agent_chat");
    expect(workspace?.requiredFlag).toBeUndefined();
    expect(agents?.items.map((item) => item.id)).toEqual([
      "agent-vault",
      "mcp-agents",
      "byok-agent",
      "ai-gateway",
      "agent-workspace",
    ]);
    expect(agents?.items.find((item) => item.id === "agent-vault")?.name).toBe("Access Groups");
    expect(agents?.items.find((item) => item.id === "agent-vault")?.href).toBe("/org/agent-access");
    expect(agents?.items.find((item) => item.id === "mcp-agents")?.name).toBe("MCP Agents");
    expect(agents?.items.find((item) => item.id === "mcp-agents")?.href).toBe("/org/mcp-agents");
    expect(agents?.items.find((item) => item.id === "byok-agent")?.name).toBe("Threads");
    expect(agents?.items.find((item) => item.id === "byok-agent")?.href).toBe("/agent");
    expect(agents?.items.find((item) => item.id === "ai-gateway")?.name).toBe("AI Providers");
    expect(agents?.items.find((item) => item.id === "ai-gateway")?.href).toBe("/org/ai-providers");
    expect(routes.find((route) => route.id === "ai-gateway")?.path).toBe("org/ai-providers");
    expect(routes.find((route) => route.id === "ai-gateway")?.requiredFlag).toBe("agent_chat");
    expect(routes.find((route) => route.id === "org-agent-access")?.requiredFlag).toBe("agentic_vault");
    expect(routes.find((route) => route.id === "org-agent-access-oauth-callback")?.path).toBe(
      "org/agent-access/oauth/callback",
    );
    expect(routes.find((route) => route.id === "org-mcp-agents")?.path).toBe("org/mcp-agents");
    expect(routes.find((route) => route.id === "org-mcp-agents")?.requiredFlag).toBe("mcp_server");
    expect(routes.find((route) => route.id === "org-agent-vault")?.redirectTo).toBe("/org/agent-access");
    expect(scopes["byok-agent"]?.({ features: [] } as never)).toBe(false);
    expect(scopes["byok-agent"]?.({ features: ["agent_chat"] } as never)).toBe(true);
    expect(scopes["ai-gateway"]?.({ features: [] } as never)).toBe(false);
    expect(scopes["ai-gateway"]?.({ features: ["agent_chat"] } as never)).toBe(true);
    expect(scopes["agent-workspace"]?.({ role: { is_admin: true }, features: [] } as never)).toBe(true);
    expect(scopes["mcp-agents"]?.({ features: [] } as never)).toBe(false);
    expect(scopes["mcp-agents"]?.({ features: ["mcp_server"] } as never)).toBe(true);
  });

  test("hides Preferences unless an org admin has at least one preference section", () => {
    const routes = getWebRoutes(coreWebModules);
    const preferences = routes.find((route) => route.id === "org-preferences");
    const scopes = coreWebModules[0]?.scopeRules ?? {};
    const admin = { role: { is_admin: true }, features: ["agentic_vault"] } as never;
    const adminWithoutVault = { role: { is_admin: true }, features: [] } as never;
    const viewer = { role: { is_admin: false, is_master: false }, features: ["agentic_vault"] } as never;

    expect(preferences?.requiredAnyFlags).toEqual(["agentic_vault"]);
    expect(preferences?.requiredFlag).toBeUndefined();
    expect(scopes["preferences"]?.(admin)).toBe(true);
    expect(scopes["preferences"]?.(adminWithoutVault)).toBe(false);
    expect(scopes["preferences"]?.(viewer)).toBe(false);
  });
});

