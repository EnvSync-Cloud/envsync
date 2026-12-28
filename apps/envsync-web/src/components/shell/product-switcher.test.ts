import { describe, expect, mock, test } from "bun:test";

mock.module("@envsync-cloud/envsync-ts-sdk", () => {
  const cache = new Map<string, unknown>();
  return new Proxy(
    { __esModule: true },
    {
      get(target, prop) {
        if (typeof prop === "string" && prop in target) {
          return (target as Record<string, unknown>)[prop];
        }
        if (typeof prop !== "string") return undefined;
        let value = cache.get(prop);
        if (!value) {
          value = class MockSdkExport {
            constructor(..._args: unknown[]) {}
          };
          cache.set(prop, value);
        }
        return value;
      },
    },
  );
});

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import { AuthContext, type IAuthContext } from "@/contexts/auth";

import { visibleProducts } from "@/lib/shell-context";

import { ProductSwitcher } from "./ProductSwitcher";

const authValue = {
  user: null,
  isLoading: false,
  isAuthenticated: true,
  token: "token",
  allowedScopes: ["agent-vault", "byok-agent"],
  authError: null,
  memberships: [],
  activeMembershipUserId: null,
  isSwitchingOrg: false,
  isCreatingOrganization: false,
  switchOrg: async () => undefined,
  createOrganization: async () => undefined,
  reloadSession: async () => undefined,
} as unknown as IAuthContext;

function renderSwitcher(
  product: "secrets" | "agent-access" | "organization",
  allowedScopes: string[] = ["agent-vault", "byok-agent"],
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree: ReactNode = createElement(
    QueryClientProvider,
    { client },
    createElement(
      AuthContext.Provider,
      { value: { ...authValue, allowedScopes } },
      createElement(
        MemoryRouter,
        { initialEntries: ["/"] },
        createElement(ProductSwitcher, {
          expanded: true,
          product,
          projectIds: [],
        }),
      ),
    ),
  );
  return renderToStaticMarkup(tree);
}

describe("ProductSwitcher", () => {
  test("labels the trigger with the active product", () => {
    const html = renderSwitcher("agent-access");
    expect(html).toContain("Agent Access");
    expect(html).toContain('data-testid="product-switcher-trigger"');
  });

  test("keeps Secret Management as the default product label", () => {
    const html = renderSwitcher("secrets");
    expect(html).toContain("Secret Management");
  });

  test("omits Agent Access when no agent nav items are in scope", () => {
    // Radix PopoverContent portals and stays closed under renderToStaticMarkup,
    // so menu item presence/absence in that HTML does not prove filtering.
    // ProductSwitcher feeds the menu from visibleProducts.
    expect(visibleProducts([]).map((item) => item.id)).toEqual(["secrets", "organization"]);
    expect(visibleProducts(["agent-vault", "byok-agent"]).map((item) => item.id)).toEqual([
      "secrets",
      "agent-access",
      "organization",
    ]);
    const html = renderSwitcher("secrets", []);
    expect(html).toContain("Secret Management");
    expect(html).not.toContain("data-agent-access-available");
  });

  test("keeps the Agent Access trigger label when the product is hidden from the menu", () => {
    const html = renderSwitcher("agent-access", []);
    expect(html).toContain("Agent Access");
    expect(html).toContain('data-testid="product-switcher-trigger"');
    expect(visibleProducts([]).map((item) => item.id)).not.toContain("agent-access");
  });

  test("marks the trigger when Agent Access is an available product", () => {
    expect(renderSwitcher("organization", ["agent-vault"])).toContain(
      'data-agent-access-available="true"',
    );
    expect(renderSwitcher("organization", [])).not.toContain("data-agent-access-available");
  });
});
