import { expect, test } from "bun:test";

import { extraPages } from "@enterprise-modules";

import type { Project, Shell } from "@/data/session.functions";

import { allItems, buildNav } from "./nav";

const FEATURES = [
  "agentic_vault",
  "agent_chat",
  "dynamic_secrets",
  "integrations",
  "kms",
  "log_forwarding",
  "mcp_server",
  "oidc",
  "project_integrations",
  "rotation",
  "saml",
];
const project = { id: "p1", name: "storefront", secrets: true, environments: [] } as unknown as Project;

function shell(change: Partial<Shell> = {}) {
  return {
    org: { name: "Acme" },
    permissions: { is_admin: true },
    role: {},
    features: FEATURES,
    limits: {},
    requests: [],
    ...change,
  } as unknown as Shell;
}

const pages = (change?: Partial<Shell>, extras = extraPages) =>
  allItems(buildNav(shell(change), project, extras)).map(({ to }) => to);
const without = (...features: string[]) => ({ features: FEATURES.filter((one) => !features.includes(one)) });

test("an admin with every feature sees every enterprise page", () => {
  const all = pages();
  for (const { to, place } of extraPages) {
    expect(all).toContain(place === "project" ? `/projects/p1/${to}` : to);
  }
});

test.each([
  ["integrations", ["/settings/integrations", "/settings/sync-history", "/projects/p1/integrations"]],
  ["saml", ["/settings/single-sign-on"]],
  ["kms", ["/settings/key-management"]],
  ["dynamic_secrets", ["/settings/password-rules", "/projects/p1/temporary-passwords"]],
])("without %s its pages are gone, and the plan stays", (feature, gone) => {
  const left = pages(without(feature));
  for (const to of gone) expect(left).not.toContain(to);
  expect(left).toContain("/settings/plan");
  expect(left).toContain("/settings/users");
});

test("a viewer sees no page that needs an admin", () => {
  const left = pages({ permissions: { can_view: true } as Shell["permissions"] });
  for (const to of ["/settings/organization", "/settings/roles", "/settings/api-keys", "/settings/plan", "/agents"]) {
    expect(left).not.toContain(to);
  }
  expect(left).toContain("/projects");
});

test("the open source edition adds nothing", () => {
  expect(pages({}, []).filter((to) => /plan|single-sign-on|rotation|integrations/.test(to))).toEqual([]);
});
