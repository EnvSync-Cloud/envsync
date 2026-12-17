import { describe, expect, mock, test } from "bun:test";

// The generated SDK ships as dist/, which this worktree does not build.
// Homepage and nav renders only need the constructor to exist; queries stay disabled.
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

import { AI_GATEWAYS_PATH, connectGatewayBody } from "@/api/byok-agent.api";
import { ContextNav } from "@/components/shell/ContextNav";
import { coreWebModules } from "@/modules/core-modules";
import { getWebRoutes } from "@/modules/load-modules";
import Dashboard from "@/pages/Dashboard";
import {
  clearConnectKey,
  initialAgentModel,
  modelFromProbe,
  type AgentWorkspaceModel,
} from "@/pages/Agent/agent-model";
import AgentPage, { AgentWorkspace } from "@/pages/Agent/AgentWorkspace";

const SENTINEL = "sk-sentinel-cln201-sheet-key";

if (typeof globalThis.localStorage === "undefined") {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
      key: (index: number) => [...store.keys()][index] ?? null,
      get length() {
        return store.size;
      },
    },
  });
}

function renderAt(path: string, node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(MemoryRouter, { initialEntries: [path] }, node),
    ),
  );
}

function renderWorkspace(model: AgentWorkspaceModel) {
  return renderAt("/agent", createElement(AgentWorkspace, { model }));
}

function composerTag(html: string) {
  return html.match(/<textarea[^>]*data-testid="agent-composer"[^>]*>/)?.[0] ?? "";
}

function hasDisabledAttribute(tag: string) {
  return /(?:^|\s)disabled(?:=|"|\s|>|$)/.test(tag);
}

function expectRegions(html: string, state: string, disabled: boolean) {
  expect(html).toContain('data-testid="agent-workspace"');
  expect(html).toContain(`data-state="${state}"`);
  expect(html).toContain('data-testid="agent-thread"');
  expect(html).toContain('data-testid="agent-composer"');
  expect(html).toContain('data-testid="agent-context"');
  const composer = composerTag(html);
  expect(composer).toContain(`data-disabled="${disabled ? "true" : "false"}"`);
  expect(hasDisabledAttribute(composer)).toBe(disabled);
}

describe("agent workspace", () => {
  test("connect sheet does not echo the key", () => {
    const dirty = {
      ...modelFromProbe(409, { code: "no_key", can_manage: true, gateways: [], projects: [] }),
      keyDraft: SENTINEL,
    };
    const request = connectGatewayBody({
      name: dirty.connectName,
      provider: dirty.connectProvider,
      model: dirty.connectModel,
      daily_spend_cap: dirty.connectSpend,
      provider_key: SENTINEL,
    });
    expect(AI_GATEWAYS_PATH).toBe("/api/ai/gateways");
    expect(request.provider_key).toBe(SENTINEL);
    expect(JSON.stringify(request).includes(SENTINEL)).toBe(true);

    const cleared = clearConnectKey(dirty);
    expect(cleared.keyDraft).toBe("");
    const html = renderWorkspace(cleared);
    const key = html.match(/<input[^>]*data-testid="agent-connect-key"[^>]*>/)?.[0] ?? "";
    expect(key).toContain('data-testid="agent-connect-key"');
    expect(key).toContain('value=""');
    expect(key.includes(SENTINEL)).toBe(false);
    expect(html.includes(SENTINEL)).toBe(false);
    expect(html).toContain('data-testid="agent-connect-sheet"');
  });

  test("workspace states", () => {
    const routes = getWebRoutes(coreWebModules);
    expect(routes.some((route) => route.id === "byok-agent" && route.path === "agent")).toBe(true);
    expect(routes.some((route) => route.id === "org-agent-workspace" && route.path === "org/agent-workspace")).toBe(true);

    const home = renderAt("/", createElement(Dashboard));
    expectRegions(home, "loading", true);
    expect(home).toContain("Checking the connected model.");

    const agent = renderAt("/agent", createElement(AgentPage));
    expectRegions(agent, "loading", true);
    expect(agent).toContain("Checking the connected model.");

    const nav = renderAt(
      "/agent",
      createElement(ContextNav, {
        expanded: true,
        product: "organization",
        appId: null,
        allowedScopes: ["byok-agent", "agent-workspace"],
      }),
    );
    expect(nav).toContain('data-testid="shell-nav-byok-agent"');
    expect(nav).toContain('data-testid="shell-nav-agent-workspace"');

    const loading = renderWorkspace(initialAgentModel());
    expectRegions(loading, "loading", true);

    const ready = modelFromProbe(200, {
      code: "ok",
      ok: true,
      can_manage: true,
      gateway: { id: "gw-1", name: "OpenAI", key_hint: "only", model: "gpt-4o-mini" },
      gateways: [{ id: "gw-1", name: "OpenAI", key_hint: "only", model: "gpt-4o-mini" }],
      projects: [{ id: "proj-1", name: "Billing" }],
    });
    const readyHtml = renderWorkspace(ready);
    expectRegions(readyHtml, "empty", false);
    expect(readyHtml).toContain("No messages yet.");
    expect(readyHtml).toContain("Selected automatically");
    expect(readyHtml).toContain("Billing");
    expect(readyHtml).toContain('data-testid="agent-send"');

    const choice = modelFromProbe(200, {
      code: "select_gateway",
      ok: false,
      can_manage: true,
      gateways: [
        { id: "gw-a", name: "Primary", key_hint: "only", model: "gpt-4o-mini" },
        { id: "gw-b", name: "Secondary", key_hint: "-key", model: "gpt-4o-mini" },
      ],
      projects: [],
    });
    const choiceHtml = renderWorkspace(choice);
    expectRegions(choiceHtml, "empty", true);
    expect(choiceHtml).toContain("Choose a model to start.");
    expect(choiceHtml).toContain("Primary");
    expect(choiceHtml).toContain("Secondary");
    expect(choiceHtml).toContain("only");
    expect(choiceHtml).toContain("-key");
    expect(choiceHtml).toContain('data-testid="agent-gateway-gw-a"');
    expect(choice.probeOk).toBe(false);

    const member = renderWorkspace(modelFromProbe(409, {
      code: "no_key",
      can_manage: false,
      gateways: [],
      projects: [],
    }));
    expectRegions(member, "no-key", true);
    expect(member).toContain("No provider key is connected.");
    expect(member).toContain("Ask an admin to connect a model.");
    expect(member.includes('data-testid="agent-connect-key"')).toBe(false);
    expect(member.includes('data-testid="agent-connect-sheet"')).toBe(false);

    const manager = renderWorkspace(modelFromProbe(409, {
      code: "no_key",
      can_manage: true,
      gateways: [],
      projects: [{ id: "proj-2", name: "API" }],
    }));
    expectRegions(manager, "no-key", true);
    expect(manager).toContain("No provider key is connected.");
    expect(manager.includes("Ask an admin to connect a model.")).toBe(false);
    expect(manager).toContain('data-testid="agent-connect-key"');
    expect(manager).toContain('value=""');

    const invalid = renderWorkspace(modelFromProbe(422, { code: "invalid_key", can_manage: true }));
    expectRegions(invalid, "invalid-key", true);
    expect(invalid).toContain("The provider key was rejected.");
    expect(invalid.includes('data-testid="agent-connect-key"')).toBe(false);

    const limited = renderWorkspace(modelFromProbe(429, { code: "rate_limited", can_manage: true }));
    expectRegions(limited, "rate-limited", true);
    expect(limited).toContain("The provider is rate limiting requests.");

    const failed = renderWorkspace(modelFromProbe(502, { code: "probe_failed", can_manage: true }));
    expectRegions(failed, "error-with-retry", true);
    expect(failed).toContain("The workspace could not be loaded.");
    expect(failed).toContain('data-testid="agent-retry"');

    const forbidden = renderWorkspace(modelFromProbe(403, {
      code: "ai_agent_forbidden",
      can_manage: true,
    }));
    expectRegions(forbidden, "permission", true);
    expect(forbidden).toContain("You do not have permission to use the AI gateway.");
    expect(forbidden.includes('data-testid="agent-connect-key"')).toBe(false);
    expect(forbidden.includes('data-testid="agent-connect-sheet"')).toBe(false);
  });
});
