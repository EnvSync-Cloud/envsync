import { describe, expect, mock, test } from "bun:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

mock.module("@envsync-cloud/envsync-ts-sdk", () => {
  const cache = new Map<string, unknown>();
  return new Proxy(
    { __esModule: true },
    {
      get(target, prop) {
        if (typeof prop === "string" && prop in target) return (target as Record<string, unknown>)[prop];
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

mock.module("@/api", () => ({
  api: {
    agentVault: {
      connectorCatalog: () => ({
        data: { catalog_id: "envsync-prebuilt", version: "2026-12-28", connectors: [] },
        isPending: false,
      }),
    },
  },
}));

mock.module("@/components/ui/dialog", () => ({
  Dialog: ({ children }: { children?: ReactNode }) => createElement("div", { "data-testid": "dialog" }, children),
  DialogContent: ({ children, ...props }: { children?: ReactNode; className?: string }) =>
    createElement("div", props, children),
  DialogHeader: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  DialogTitle: ({ children }: { children?: ReactNode }) => createElement("h2", null, children),
  DialogDescription: ({ children }: { children?: ReactNode }) => createElement("p", null, children),
  DialogFooter: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
}));

import type { ConnectorCatalogEntry } from "@/api/agent-vault.api";
import {
  AddConnectorDialog,
  CONNECTOR_CATEGORY_FILTERS,
  connectorAuthLabel,
  filterConnectorCatalog,
} from "./AddConnectorDialog";

const catalog: ConnectorCatalogEntry[] = [
  {
    id: "firecrawl",
    name: "Firecrawl",
    kind: "api",
    category: "AI",
    host: "api.firecrawl.dev",
    endpoint: null,
    mcp_transport: null,
    auth_scheme: "bearer",
    header_name: "Authorization",
    header_prefix: "Bearer ",
    query_param: null,
    env_name: "FIRECRAWL_API_KEY",
    static_headers: {},
    secret_headers: [],
    user_fields: [],
    logo_url: null,
    tags: ["crawler"],
  },
  {
    id: "linear-mcp",
    name: "Linear",
    kind: "mcp",
    category: "Developer tools",
    host: "mcp.linear.app",
    endpoint: "https://mcp.linear.app/mcp",
    mcp_transport: "streamable-http",
    auth_scheme: "bearer",
    header_name: "Authorization",
    header_prefix: "Bearer ",
    query_param: null,
    env_name: "LINEAR_API_KEY",
    static_headers: {},
    secret_headers: [],
    user_fields: [],
    logo_url: "/logos/connectors/linear.svg",
    tags: [],
  },
  {
    id: "supabase",
    name: "Supabase",
    kind: "api",
    category: "Database",
    host: "{project_ref}.supabase.co",
    endpoint: null,
    mcp_transport: null,
    auth_scheme: "bearer",
    header_name: "Authorization",
    header_prefix: "Bearer ",
    query_param: null,
    env_name: "SUPABASE_KEY",
    static_headers: {},
    secret_headers: [{ name: "apikey", prefix: "" }],
    user_fields: [{ id: "project_ref", label: "Project ref", required: true, placeholder: "abcdefghijklmnop" }],
    logo_url: "/logos/connectors/supabase.svg",
    tags: [],
  },
  {
    id: "openai-docs-mcp",
    name: "OpenAI Docs",
    kind: "mcp",
    category: "AI",
    host: "developers.openai.com",
    endpoint: "https://developers.openai.com/mcp",
    mcp_transport: "streamable-http",
    auth_scheme: "none",
    header_name: null,
    header_prefix: null,
    query_param: null,
    env_name: null,
    static_headers: {},
    secret_headers: [],
    user_fields: [],
    logo_url: null,
    tags: [],
  },
  {
    id: "stripe",
    name: "Stripe",
    kind: "api",
    category: "Payments",
    host: "api.stripe.com",
    endpoint: null,
    mcp_transport: null,
    auth_scheme: "bearer",
    header_name: "Authorization",
    header_prefix: "Bearer ",
    query_param: null,
    env_name: "STRIPE_API_KEY",
    static_headers: {},
    secret_headers: [],
    user_fields: [],
    logo_url: "/logos/connectors/stripe.svg",
    tags: [],
  },
  {
    id: "slack-mcp",
    name: "Slack MCP",
    kind: "mcp",
    category: "Communication",
    host: "mcp.slack.com",
    endpoint: "https://mcp.slack.com/mcp",
    mcp_transport: "streamable-http",
    auth_scheme: "oauth",
    header_name: "Authorization",
    header_prefix: "Bearer ",
    query_param: null,
    env_name: null,
    static_headers: {},
    secret_headers: [],
    user_fields: [],
    oauth_requires_client: true,
    logo_url: null,
    tags: [],
  },
  {
    id: "notion-mcp",
    name: "Notion MCP",
    kind: "mcp",
    category: "Communication",
    host: "mcp.notion.com",
    endpoint: "https://mcp.notion.com/mcp",
    mcp_transport: "streamable-http",
    auth_scheme: "oauth",
    header_name: "Authorization",
    header_prefix: "Bearer ",
    query_param: null,
    env_name: null,
    static_headers: {},
    secret_headers: [],
    user_fields: [],
    oauth_requires_client: false,
    logo_url: "/logos/connectors/notion.svg",
    tags: [],
  },
];

function renderDialog(props: Partial<Parameters<typeof AddConnectorDialog>[0]> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(AddConnectorDialog, {
        open: true,
        onOpenChange: () => undefined,
        groupName: "Research Group",
        isSubmitting: false,
        onSubmit: () => undefined,
        connectors: catalog,
        ...props,
      }),
    ),
  );
}

describe("attach connector dialog", () => {
  test("filters the registry by kind, category, and search", () => {
    expect(filterConnectorCatalog(catalog, "", "api", "").map((item) => item.id)).toEqual([
      "firecrawl",
      "supabase",
      "stripe",
    ]);
    expect(filterConnectorCatalog(catalog, "", "mcp", "").map((item) => item.id)).toEqual([
      "linear-mcp",
      "openai-docs-mcp",
      "slack-mcp",
      "notion-mcp",
    ]);
    expect(filterConnectorCatalog(catalog, "linear", "all", "").map((item) => item.id)).toEqual(["linear-mcp"]);
    expect(filterConnectorCatalog(catalog, "crawler", "all", "").map((item) => item.id)).toEqual(["firecrawl"]);
    expect(filterConnectorCatalog(catalog, "", "all", "Payments").map((item) => item.id)).toEqual(["stripe"]);
    expect(CONNECTOR_CATEGORY_FILTERS).toContain("Developer tools");
    expect(CONNECTOR_CATEGORY_FILTERS).toContain("Design");
    expect(CONNECTOR_CATEGORY_FILTERS).toContain("CRM & Support");
  });

  test("step 1 shows search, All/API/MCP, category, presets, and Custom", () => {
    const html = renderDialog();
    expect(html).toContain('data-testid="connector-picker"');
    expect(html).toContain('data-testid="catalog-search"');
    expect(html).toContain('data-testid="catalog-kind-all"');
    expect(html).toContain('data-testid="catalog-kind-api"');
    expect(html).toContain('data-testid="catalog-kind-mcp"');
    expect(html).toContain('data-testid="catalog-category"');
    expect(html).toContain('data-testid="catalog-custom"');
    expect(html).toContain("Firecrawl");
    expect(html).toContain("OpenAI Docs");
    expect(html).toContain("Custom");
    expect(html).toContain('data-testid="connector-logo"');
    expect(html).toContain('src="/logos/connectors/stripe.svg"');
    expect(html).toContain("MCP");
    expect(html).toContain("OAuth app required");
    expect(html).toContain("API key");
    expect(html).not.toContain('data-testid="connector-configure"');
  });

  test("catalog labels distinguish API keys from operator OAuth apps", () => {
    expect(connectorAuthLabel(catalog.find((item) => item.id === "stripe")!)).toBe("API key");
    expect(connectorAuthLabel(catalog.find((item) => item.id === "slack-mcp")!)).toBe("OAuth app required");
    expect(connectorAuthLabel(catalog.find((item) => item.id === "notion-mcp")!)).toBe("OAuth");
    expect(connectorAuthLabel({ ...catalog.find((item) => item.id === "firecrawl")!, tags: ["pat"] })).toBe("PAT");
  });

  test("custom connector form includes a logo URL field", () => {
    const html = renderDialog({ initialSelection: "custom" });
    expect(html).toContain('data-testid="connector-logo-url"');
    expect(html).toContain("Logo URL");
    expect(html).toContain('data-testid="connector-logo"');
  });

  test("Firecrawl step 2 shows only the key and keeps Advanced collapsed", () => {
    const html = renderDialog({ initialSelection: catalog[0] });
    expect(html).toContain('data-testid="connector-configure"');
    expect(html).toContain('data-testid="connector-secret"');
    expect(html).toContain("API key or token");
    expect(html).toContain('data-testid="connector-advanced-toggle"');
    expect(html).not.toContain('data-testid="connector-host"');
    expect(html).not.toContain('data-testid="connector-mcp-url"');
    expect(html).not.toContain('id="connector-header-name"');
    expect(html).not.toContain('data-testid="connector-env-name"');
  });

  test("Supabase step 2 asks for the project ref and key", () => {
    const html = renderDialog({ initialSelection: catalog.find((item) => item.id === "supabase") });
    expect(html).toContain('data-testid="connector-field-project_ref"');
    expect(html).toContain("Project ref");
    expect(html).toContain('data-testid="connector-secret"');
    expect(html).not.toContain('data-testid="connector-host"');
  });

  test("OpenAI Docs attaches with no secret input", () => {
    const html = renderDialog({ initialSelection: catalog.find((item) => item.id === "openai-docs-mcp") });
    expect(html).toContain("Attach OpenAI Docs");
    expect(html).not.toContain('data-testid="connector-secret"');
    expect(html).toContain('data-testid="add-connector-submit"');
    expect(html).not.toMatch(/data-testid="add-connector-submit"[^>]*disabled/);
  });

  test("Slack MCP step 2 asks only for OAuth app credentials", () => {
    const html = renderDialog({ initialSelection: catalog.find((item) => item.id === "slack-mcp") });
    expect(html).toContain("Attach Slack MCP");
    expect(html).toContain("OAuth app you create at the provider");
    expect(html).toContain('data-testid="connector-oauth-client"');
    expect(html).toContain('data-testid="connector-oauth-secret"');
    expect(html).not.toContain('data-testid="connector-secret"');
    expect(html).not.toContain('data-testid="connector-oauth-authorize"');
  });

  test("Notion MCP step 2 has no secret fields", () => {
    const html = renderDialog({ initialSelection: catalog.find((item) => item.id === "notion-mcp") });
    expect(html).toContain("Attach Notion MCP");
    expect(html).not.toContain('data-testid="connector-secret"');
    expect(html).not.toContain('data-testid="connector-oauth-secret"');
    expect(html).not.toMatch(/data-testid="add-connector-submit"[^>]*disabled/);
  });
});
