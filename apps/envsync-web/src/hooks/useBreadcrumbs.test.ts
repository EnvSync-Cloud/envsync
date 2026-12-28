import { describe, expect, test } from "bun:test";

import { buildBreadcrumbs, isProjectIdSegment, labelForSegment } from "../lib/breadcrumbs";

const APP_ID = "11111111-1111-4111-8111-111111111111";
const apps = [{ id: APP_ID, name: "Core Platform" }];

describe("breadcrumb labels", () => {
  test("prefers Organization copy and the new route prefixes", () => {
    expect(labelForSegment("org")).toBe("Organization");
    expect(labelForSegment("organisation")).toBe("Organization");
    expect(labelForSegment("projects")).toBe("Projects");
    expect(labelForSegment("certificates")).toBe("Certificates");
    expect(labelForSegment("pit")).toBe("Recovery");
    expect(labelForSegment("access")).toBe("Access");
    expect(labelForSegment("approvals")).toBe("Approvals");
    expect(labelForSegment("environments")).toBe("Environments");
    expect(labelForSegment("egress-allowlist")).toBe("Egress allowlist");
    expect(labelForSegment("vault-access-policies")).toBe("Vault access policies");
    expect(labelForSegment("acme")).toBe("Internal ACME");
  });

  test("treats project ids as detail segments", () => {
    expect(isProjectIdSegment(APP_ID)).toBe(true);
    expect(isProjectIdSegment("create")).toBe(false);
  });

  test("adds a Variables crumb on project detail routes", () => {
    expect(buildBreadcrumbs(`/projects/${APP_ID}`, apps).map((crumb) => crumb.label)).toEqual([
      "Projects",
      "Core Platform",
      "Variables",
    ]);
    expect(buildBreadcrumbs(`/projects/${APP_ID}/secrets`, apps).map((crumb) => crumb.label)).toEqual([
      "Projects",
      "Core Platform",
      "Secrets",
    ]);
    expect(
      buildBreadcrumbs(`/projects/${APP_ID}/settings/service-tokens`, apps).map((crumb) => crumb.label),
    ).toEqual(["Projects", "Core Platform", "Settings", "Service Tokens"]);
    expect(buildBreadcrumbs("/org/certificates").map((crumb) => crumb.label)).toEqual([
      "Certificates",
    ]);
    expect(buildBreadcrumbs("/gpgkeys").map((crumb) => crumb.label)).toEqual(["GPG Keys"]);
    expect(buildBreadcrumbs("/org/users").map((crumb) => crumb.label)).toEqual([
      "Organization",
      "Users",
    ]);
    expect(buildBreadcrumbs("/org/access/users").map((crumb) => crumb.label)).toEqual([
      "Organization",
      "Access",
      "Users",
    ]);
    expect(buildBreadcrumbs(`/projects/${APP_ID}/approvals`, apps).map((crumb) => crumb.label)).toEqual([
      "Projects",
      "Core Platform",
      "Approvals",
    ]);
    expect(buildBreadcrumbs(`/projects/${APP_ID}/environments`, apps).map((crumb) => crumb.label)).toEqual([
      "Projects",
      "Core Platform",
      "Environments",
    ]);
    expect(buildBreadcrumbs("/org/agent-access").map((crumb) => crumb.label)).toEqual(["Access Groups"]);
    expect(buildBreadcrumbs("/org/mcp-agents").map((crumb) => crumb.label)).toEqual(["MCP Agents"]);
    expect(buildBreadcrumbs("/org/ai-providers").map((crumb) => crumb.label)).toEqual(["AI Providers"]);
    expect(buildBreadcrumbs("/org/agent-workspace").map((crumb) => crumb.label)).toEqual(["Workspace"]);
    expect(buildBreadcrumbs("/agent").map((crumb) => crumb.label)).toEqual(["Threads"]);
    expect(buildBreadcrumbs("/projects/rotation").map((crumb) => crumb.label)).toEqual([
      "Projects",
      "Rotation",
    ]);
    expect(buildBreadcrumbs("/projects/dynamic-secrets").map((crumb) => crumb.label)).toEqual([
      "Projects",
      "Dynamic secrets",
    ]);
  });
});
