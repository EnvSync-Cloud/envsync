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

import { connectGatewayBody, orgGatewayFromApi } from "@/api/byok-agent.api";
import { coreWebModules } from "@/modules/core-modules";
import { getWebNavItems, getWebRoutes } from "@/modules/load-modules";
import {
  clearProviderKey,
  editFormFor,
  gatewayPatchFromEdit,
  initialAiProvidersModel,
  modelsLabel,
  type AiProvidersModel,
} from "@/pages/AiProviders/ai-providers-model";
import { AiProvidersView } from "@/pages/AiProviders";

const SENTINEL = "sk-sentinel-ai-providers-key";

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

function renderProviders(model: AiProvidersModel) {
  return renderAt("/org/ai-providers", createElement(AiProvidersView, { model }));
}

function listedModel(overrides: Partial<AiProvidersModel> = {}): AiProvidersModel {
  return {
    ...initialAiProvidersModel(),
    state: "ready",
    canManage: true,
    gateways: [
      {
        id: "gw-1",
        name: "OpenAI",
        provider: "openai",
        allowed_models: ["gpt-4o-mini"],
        daily_spend_cap: "25.000000",
        key_hint: "only",
      },
    ],
    ...overrides,
  };
}

describe("AI Providers settings", () => {
  test("lists org gateways with a key hint and never a raw key", () => {
    const dirty = listedModel({
      form: { ...initialAiProvidersModel().form, provider_key: SENTINEL },
    });
    const html = renderProviders(clearProviderKey(dirty));
    expect(html).toContain('data-testid="ai-providers-page"');
    expect(html).toContain('data-testid="ai-providers-list"');
    expect(html).toContain('data-testid="ai-providers-row-gw-1"');
    expect(html).toContain("OpenAI");
    expect(html).toContain("openai");
    expect(html).toContain("gpt-4o-mini");
    expect(html).toContain("25.000000");
    expect(html).toContain("only");
    expect(html).toContain('data-testid="ai-providers-connect-sheet"');
    expect(html).toContain('data-testid="ai-providers-connect-key"');
    expect(html.includes(SENTINEL)).toBe(false);
    const key = html.match(/<input[^>]*data-testid="ai-providers-connect-key"[^>]*>/)?.[0] ?? "";
    expect(key).toContain('value=""');
    expect(key.includes(SENTINEL)).toBe(false);

    const leaked = orgGatewayFromApi({
      id: "gw-1",
      name: "OpenAI",
      provider: "openai",
      allowed_models: ["gpt-4o-mini"],
      daily_spend_cap: "25",
      key_hint: "only",
      provider_key: SENTINEL,
      key: SENTINEL,
    });
    expect(leaked).not.toBeNull();
    expect(JSON.stringify(leaked).includes(SENTINEL)).toBe(false);
    expect(leaked?.key_hint).toBe("only");
    expect(modelsLabel(leaked!)).toBe("gpt-4o-mini");
  });

  test("hides create, edit, and delete from members who cannot manage", () => {
    const html = renderProviders(listedModel({ canManage: false }));
    expect(html).toContain("OpenAI");
    expect(html).toContain("only");
    expect(html.includes('data-testid="ai-providers-connect-sheet"')).toBe(false);
    expect(html.includes('data-testid="ai-providers-connect-key"')).toBe(false);
    expect(html.includes('data-testid="ai-providers-edit-gw-1"')).toBe(false);
    expect(html.includes('data-testid="ai-providers-delete-gw-1"')).toBe(false);
  });

  test("managers can edit the cap, rotate a key, and delete", () => {
    const gateway = listedModel().gateways[0];
    const html = renderProviders({
      ...listedModel(),
      edit: { ...editFormFor(gateway), provider_key: "" },
    });
    expect(html).toContain('data-testid="ai-providers-edit-form-gw-1"');
    expect(html).toContain('data-testid="ai-providers-rotate-key-gw-1"');
    expect(html).toContain('data-testid="ai-providers-delete-gw-1"');
    expect(html).toContain('data-testid="ai-providers-save-gw-1"');
    expect(html.includes(SENTINEL)).toBe(false);

    const request = connectGatewayBody({
      name: "OpenAI",
      provider: "openai",
      model: "gpt-4o-mini",
      daily_spend_cap: "40",
      provider_key: SENTINEL,
    });
    expect(request.provider_key).toBe(SENTINEL);
    expect(request.daily_spend_cap).toBe("40");

    const multi = {
      id: "gw-1",
      name: "OpenAI",
      provider: "openai",
      allowed_models: ["gpt-4o-mini", "gpt-4o"],
      daily_spend_cap: "25.000000",
      key_hint: "only",
    };
    expect(editFormFor(multi).model).toBe("gpt-4o-mini, gpt-4o");
    const keyOnly = gatewayPatchFromEdit({
      gateway: multi,
      model: "gpt-4o-mini, gpt-4o",
      daily_spend_cap: "25.000000",
      provider_key: SENTINEL,
    });
    expect(keyOnly).toEqual({ provider_key: SENTINEL });
    expect("prices" in keyOnly).toBe(false);
    expect("allowed_models" in keyOnly).toBe(false);
    const capOnly = gatewayPatchFromEdit({
      gateway: multi,
      model: "gpt-4o-mini, gpt-4o",
      daily_spend_cap: "40",
      provider_key: "",
    });
    expect(capOnly).toEqual({ daily_spend_cap: "40" });
    const modelsChanged = gatewayPatchFromEdit({
      gateway: multi,
      model: "gpt-4o-mini",
      daily_spend_cap: "25.000000",
      provider_key: "",
    });
    expect(modelsChanged).toEqual({ allowed_models: ["gpt-4o-mini"] });
  });

  test("empty list copy and Agent Access nav target", () => {
    const empty = renderProviders(listedModel({ gateways: [], canManage: true }));
    expect(empty).toContain("No AI providers are connected.");
    expect(empty).toContain('data-testid="ai-providers-connect-sheet"');

    const routes = getWebRoutes(coreWebModules);
    const items = getWebNavItems(coreWebModules);
    expect(routes.some((route) => route.id === "ai-gateway" && route.path === "org/ai-providers")).toBe(true);
    expect(items.some((item) => item.id === "ai-gateway" && item.name === "AI Providers" && item.href === "/org/ai-providers")).toBe(true);
  });
});
