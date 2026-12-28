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

import {
  AI_CHAT_COMPLETIONS_PATH,
  AI_USAGE_PATH,
  AI_USAGE_RECORDS_PATH,
  connectGatewayBody,
  orgGatewayFromApi,
  usageRecordFromApi,
  usageReportFromApi,
} from "@/api/byok-agent.api";
import { coreWebModules } from "@/modules/core-modules";
import { getWebNavItems, getWebRoutes } from "@/modules/load-modules";
import {
  applyLoadIfCurrent,
  clearProviderKey,
  connectRequiresRealRates,
  editFormFor,
  failedProviderMutation,
  gatewayPatchFromEdit,
  initialAiProvidersModel,
  MODEL_PROXY_HEADER,
  MODEL_PROXY_PATH,
  modelProxySnippet,
  modelsLabel,
  runGatewayDelete,
  runGatewayUpdate,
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
        prices: [{ model: "gpt-4o-mini", input_per_million: "1", output_per_million: "2" }],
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
    expect(request.prices).toEqual([{ model: "gpt-4o-mini", input_per_million: 0, output_per_million: 0 }]);
    expect(connectGatewayBody({
      name: "OpenAI",
      provider: "openai",
      model: "gpt-4o-mini",
      daily_spend_cap: "40",
      provider_key: SENTINEL,
      input_per_million: "5",
      output_per_million: "15",
    }).prices).toEqual([{ model: "gpt-4o-mini", input_per_million: 5, output_per_million: 15 }]);

    const multi = {
      id: "gw-1",
      name: "OpenAI",
      provider: "openai",
      allowed_models: ["gpt-4o-mini", "gpt-4o"],
      daily_spend_cap: "25.000000",
      key_hint: "only",
      prices: [
        { model: "gpt-4o-mini", input_per_million: "1", output_per_million: "2" },
        { model: "gpt-4o", input_per_million: "5", output_per_million: "15" },
      ],
    };
    expect(editFormFor(multi).model).toBe("gpt-4o-mini, gpt-4o");
    const keyOnly = gatewayPatchFromEdit({
      gateway: multi,
      model: "gpt-4o-mini, gpt-4o",
      daily_spend_cap: "25.000000",
      provider_key: SENTINEL,
    });
    expect(keyOnly).toEqual({ ok: true, patch: { provider_key: SENTINEL } });
    if (!keyOnly.ok) throw new Error("expected key-only patch");
    expect("prices" in keyOnly.patch).toBe(false);
    expect("allowed_models" in keyOnly.patch).toBe(false);
    const capOnly = gatewayPatchFromEdit({
      gateway: multi,
      model: "gpt-4o-mini, gpt-4o",
      daily_spend_cap: "40",
      provider_key: "",
    });
    expect(capOnly).toEqual({ ok: true, patch: { daily_spend_cap: "40" } });
    const modelsChanged = gatewayPatchFromEdit({
      gateway: multi,
      model: "gpt-4o-mini",
      daily_spend_cap: "25.000000",
      provider_key: "",
    });
    expect(modelsChanged).toEqual({ ok: true, patch: { allowed_models: ["gpt-4o-mini"] } });
  });

  test("rejects an empty model edit and comma-only cap saves keep the stored id", () => {
    const comma = {
      id: "gw-1",
      name: "Custom",
      provider: "openai",
      allowed_models: ["custom,model"],
      daily_spend_cap: "25.000000",
      key_hint: "only",
      prices: [{ model: "custom,model", input_per_million: "1", output_per_million: "2" }],
    };
    expect(editFormFor(comma).model).toBe("custom,model");
    expect(gatewayPatchFromEdit({
      gateway: comma,
      model: "",
      daily_spend_cap: "25.000000",
      provider_key: "",
    })).toEqual({ ok: false, error: "Enter at least one model." });
    const capOnly = gatewayPatchFromEdit({
      gateway: comma,
      model: "custom,model",
      daily_spend_cap: "40",
      provider_key: "",
    });
    expect(capOnly).toEqual({ ok: true, patch: { daily_spend_cap: "40" } });
    if (!capOnly.ok) throw new Error("expected cap-only patch");
    expect("allowed_models" in capOnly.patch).toBe(false);
  });

  test("blocks a newly added model until pricing is configured and merges existing rates", () => {
    const gateway = listedModel().gateways[0];
    expect(gatewayPatchFromEdit({
      gateway,
      model: "gpt-4o-mini, gpt-4o",
      daily_spend_cap: "25.000000",
      provider_key: "",
    })).toEqual({ ok: false, error: "Configure pricing for newly added models before saving." });
    expect(gatewayPatchFromEdit({
      gateway,
      model: "gpt-4o-mini, gpt-4o",
      daily_spend_cap: "25.000000",
      provider_key: "",
      input_per_million: "0",
      output_per_million: "0",
    })).toEqual({
      ok: false,
      error: "Newly added models need a real rate so usage counts toward the spend cap.",
    });
    expect(gatewayPatchFromEdit({
      gateway,
      model: "gpt-4o-mini, gpt-4o",
      daily_spend_cap: "25.000000",
      provider_key: "",
      input_per_million: "5",
      output_per_million: "15",
    })).toEqual({
      ok: true,
      patch: {
        allowed_models: ["gpt-4o-mini", "gpt-4o"],
        prices: [
          { model: "gpt-4o-mini", input_per_million: 1, output_per_million: 2 },
          { model: "gpt-4o", input_per_million: 5, output_per_million: 15 },
        ],
      },
    });
  });

  test("mutation helpers clear the key and ignore a stale reload", async () => {
    const dirty = listedModel({
      form: { ...initialAiProvidersModel().form, provider_key: SENTINEL },
      edit: { ...editFormFor(listedModel().gateways[0]), provider_key: SENTINEL },
    });
    const failed = failedProviderMutation(dirty, "The provider could not be updated.");
    expect(failed.form.provider_key).toBe("");
    expect(failed.edit?.provider_key).toBe("");
    expect(failed.state).toBe("error");
    expect(failed.errorDetail).toBe("The provider could not be updated.");

    const rejected = await runGatewayUpdate({
      id: "gw-1",
      patch: { daily_spend_cap: "40" },
      update: async () => {
        throw new Error("rotate failed");
      },
    });
    expect(rejected).toEqual({ ok: false, message: "rotate failed" });
    expect(failedProviderMutation(dirty, rejected.ok ? "" : rejected.message).form.provider_key).toBe("");

    let removed = false;
    const deleted = await runGatewayDelete({
      id: "gw-1",
      remove: async () => {
        removed = true;
      },
    });
    expect(deleted).toEqual({ ok: true });
    expect(removed).toBe(true);

    const applied: string[] = [];
    expect(applyLoadIfCurrent(1, 2, "stale", (value) => applied.push(value))).toBe(false);
    expect(applyLoadIfCurrent(2, 2, "fresh", (value) => applied.push(value))).toBe(true);
    expect(applied).toEqual(["fresh"]);
    expect(connectRequiresRealRates(0)).toBe(false);
    expect(connectRequiresRealRates(1)).toBe(true);
  });

  test("edit form keeps pricing fields and warns before a second gateway", () => {
    const gateway = listedModel().gateways[0];
    const html = renderProviders({
      ...listedModel(),
      edit: editFormFor(gateway),
      formError: "Configure pricing for newly added models before saving.",
    });
    expect(html).toContain('data-testid="ai-providers-edit-input-price-gw-1"');
    expect(html).toContain('data-testid="ai-providers-edit-output-price-gw-1"');
    expect(html).toContain('data-testid="ai-providers-form-error"');
    expect(html).toContain("Configure pricing for newly added models before saving.");
    expect(html).toContain('data-testid="ai-providers-second-gateway-warning"');
    expect(html).toContain("Chat completions clients that do not name a gateway will stop routing if another provider is added.");
  });

  test("Model Proxy panel shows endpoint, header, auth, usage, and a secret-free snippet", () => {
    expect(AI_USAGE_PATH).toBe("/api/ai/usage");
    expect(AI_USAGE_RECORDS_PATH).toBe("/api/ai/usage/records");
    expect(AI_CHAT_COMPLETIONS_PATH).toBe("/api/ai/v1/chat/completions");
    expect(MODEL_PROXY_PATH).toBe("/api/ai/v1/chat/completions");
    expect(MODEL_PROXY_HEADER).toBe("x-envsync-gateway");

    const snippet = modelProxySnippet({ gateway: "gw-1", model: "gpt-4o-mini" });
    expect(snippet).toContain("POST");
    expect(snippet).toContain("/api/ai/v1/chat/completions");
    expect(snippet).toContain("x-envsync-gateway: gw-1");
    expect(snippet).toContain("$ENVSYNC_TOKEN");
    expect(snippet.includes(SENTINEL)).toBe(false);
    expect(snippet.includes("sk-")).toBe(false);

    const html = renderProviders(listedModel({
      usage: {
        totals: {
          requests: 4,
          input_tokens: 120,
          output_tokens: 40,
          estimated_cost: "0.000000",
          allowed: 3,
          denied: 1,
        },
        group_by: "model",
        groups: [{
          key: "gpt-4o-mini",
          label: "gpt-4o-mini",
          requests: 4,
          input_tokens: 120,
          output_tokens: 40,
          estimated_cost: "0.000000",
          allowed: 3,
          denied: 1,
        }],
      },
      records: [{
        id: "u-1",
        gateway_id: "gw-1",
        identity_type: "user",
        identity_label: "Ada",
        provider: "openai",
        model: "gpt-4o-mini",
        input_tokens: 30,
        output_tokens: 10,
        status: "ok",
        estimated_cost: "0.000000",
        created_at: "2026-12-28T00:00:00.000Z",
      }],
    }));
    expect(html).toContain('data-testid="ai-providers-proxy-panel"');
    expect(html).toContain("POST /api/ai/v1/chat/completions");
    expect(html).toContain("x-envsync-gateway");
    expect(html).toContain("EnvSync session, JWT, or DPoP");
    expect(html).toContain("Organization API keys");
    expect(html).toContain("Service tokens on POST /api/ai/v1/chat/completions");
    expect(html).toContain('data-testid="ai-providers-proxy-snippet"');
    expect(html).toContain("$ENVSYNC_TOKEN");
    expect(html).toContain("x-envsync-gateway: gw-1");
    expect(html.includes(SENTINEL)).toBe(false);
    expect(html).toContain('data-testid="ai-providers-usage"');
    expect(html).toContain('data-testid="ai-providers-usage-totals"');
    expect(html).toContain("120");
    expect(html).toContain("Ada");
    expect(html).toContain('data-testid="ai-providers-usage-row-u-1"');

    const leaked = usageRecordFromApi({
      id: "u-2",
      gateway_id: "gw-1",
      identity_type: "user",
      identity_label: "Ada",
      provider: "openai",
      model: "gpt-4o-mini",
      input_tokens: 1,
      output_tokens: 1,
      status: "ok",
      estimated_cost: "0.000000",
      created_at: "2026-12-28T00:00:00.000Z",
      provider_key: SENTINEL,
      key: SENTINEL,
      token: SENTINEL,
    });
    expect(leaked).not.toBeNull();
    expect(JSON.stringify(leaked).includes(SENTINEL)).toBe(false);
    const report = usageReportFromApi({
      totals: { requests: 1, input_tokens: 1, output_tokens: 1, estimated_cost: "0", allowed: 1, denied: 0, provider_key: SENTINEL },
      group_by: "model",
      groups: [{ key: "gpt-4o-mini", requests: 1, input_tokens: 1, output_tokens: 1, estimated_cost: "0", allowed: 1, denied: 0, key_material: SENTINEL }],
      provider_key: SENTINEL,
    });
    expect(JSON.stringify(report).includes(SENTINEL)).toBe(false);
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
