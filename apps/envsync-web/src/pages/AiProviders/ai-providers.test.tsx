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
  AI_GATEWAY_ALLOWLIST_PATH,
  AI_POLICIES_PATH,
  AI_USAGE_PATH,
  AI_USAGE_RECORDS_PATH,
  connectGatewayBody,
  orgGatewayFromApi,
  policyFromApi,
  usageRecordFromApi,
  usageReportFromApi,
  type AiGatewayPolicy,
  type OrgAiGateway,
} from "@/api/byok-agent.api";
import { coreWebModules } from "@/modules/core-modules";
import { getWebNavItems, getWebRoutes } from "@/modules/load-modules";
import {
  applyLoadIfCurrent,
  clearProviderKey,
  connectRequiresRealRates,
  editFormFor,
  emptyProviderForm,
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
import {
  applyProviderDefaults,
  catalogEntry,
  catalogGroups,
  catalogHint,
  isNativeNonOpenAiHost,
  needsCompletedBaseUrl,
  visibleCatalog,
} from "@/pages/AiProviders/ai-providers-catalog";
import {
  accessLogStatusLabel,
  accessLogTone,
  draftFromPolicy,
  emptyPolicyDraft,
  filterPolicies,
  policyWriteFromDraft,
  routePoliciesFromApi,
} from "@/pages/AiProviders/ai-providers-policy";
import {
  buildTrafficPlane,
  compactCapLabel,
  highlightedPlaneIds,
  planeReadout,
  togglePlaneSelection,
} from "@/pages/AiProviders/ai-providers-routing";
import { AiProvidersView } from "@/pages/AiProviders";

const SENTINEL = "sk-sentinel-ai-providers-key";

if (typeof globalThis.sessionStorage === "undefined") {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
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

function renderProviders(model: AiProvidersModel, selectedNodeId?: string | null) {
  return renderAt("/org/ai-providers", createElement(AiProvidersView, { model, selectedNodeId }));
}

function samplePolicy(overrides: Partial<AiGatewayPolicy> = {}): AiGatewayPolicy {
  return {
    id: "pol-1",
    org_id: "org-1",
    gateway_id: "gw-1",
    name: "Engineering budget",
    description: "Cap engineering spend",
    enabled: true,
    source_scope: "all",
    source_ids: [],
    allowed_models: ["gpt-4o-mini"],
    group_budget_limit: "40",
    individual_budget_limit: "10",
    budget_reset_days: 30,
    group_token_limit: 50_000,
    individual_token_limit: 5_000,
    token_reset_days: 1,
    pii_redaction_enabled: true,
    pii_redaction_mode: "redact",
    prompt_capture_enabled: true,
    prompt_capture_retention_days: 30,
    created_at: "2026-12-28T00:00:00.000Z",
    updated_at: "2026-12-28T00:00:00.000Z",
    ...overrides,
  };
}

function sampleOrgGateway(overrides: Partial<OrgAiGateway> = {}): OrgAiGateway {
  return {
    id: "gw-1",
    name: "OpenAI",
    provider: "openai",
    allowed_models: ["gpt-4o-mini"],
    daily_spend_cap: "25.000000",
    key_hint: "only",
    prices: [{ model: "gpt-4o-mini", input_per_million: "1", output_per_million: "2" }],
    base_url: "https://api.openai.com/v1",
    auth_group: null,
    step_up_required: false,
    app_id: null,
    is_default: true,
    ...overrides,
  };
}

function listedModel(overrides: Partial<AiProvidersModel> = {}): AiProvidersModel {
  return {
    ...initialAiProvidersModel(),
    state: "ready",
    canManage: true,
    gateways: [sampleOrgGateway()],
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
    expect(html).toContain('data-testid="ai-providers-default-gw-1"');
    expect(html).toContain('data-testid="ai-providers-auth-group"');
    expect(html).toContain('data-testid="ai-providers-app-id"');
    expect(html).toContain('data-testid="ai-providers-step-up"');
    expect(html).toContain('data-testid="ai-providers-allowlist"');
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
    const html = renderProviders(listedModel({ canManage: false, policies: [samplePolicy()] }));
    expect(html).toContain("OpenAI");
    expect(html).toContain("only");
    expect(html.includes('data-testid="ai-providers-connect-sheet"')).toBe(false);
    expect(html.includes('data-testid="ai-providers-connect-key"')).toBe(false);
    expect(html.includes('data-testid="ai-providers-edit-gw-1"')).toBe(false);
    expect(html.includes('data-testid="ai-providers-delete-gw-1"')).toBe(false);
    expect(html.includes('data-testid="ai-providers-add-policy"')).toBe(false);
    expect(html.includes('data-testid="ai-providers-policy-edit-pol-1"')).toBe(false);
    expect(html.includes('data-testid="ai-providers-policy-delete-pol-1"')).toBe(false);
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
    expect(html).toContain('data-testid="ai-providers-edit-auth-group-gw-1"');
    expect(html).toContain('data-testid="ai-providers-edit-app-id-gw-1"');
    expect(html).toContain('data-testid="ai-providers-edit-step-up-gw-1"');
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

    const multi = sampleOrgGateway({
      allowed_models: ["gpt-4o-mini", "gpt-4o"],
      prices: [
        { model: "gpt-4o-mini", input_per_million: "1", output_per_million: "2" },
        { model: "gpt-4o", input_per_million: "5", output_per_million: "15" },
      ],
    });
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
    const comma = sampleOrgGateway({
      name: "Custom",
      allowed_models: ["custom,model"],
      prices: [{ model: "custom,model", input_per_million: "1", output_per_million: "2" }],
    });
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
    })).toEqual({ ok: false, error: "Configure input/output prices on the provider Edit form before adding a model." });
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
    if (rejected.ok === false) {
      expect(failedProviderMutation(dirty, rejected.message).form.provider_key).toBe("");
    }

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
    expect(connectRequiresRealRates(0, "25")).toBe(true);
    expect(connectRequiresRealRates(0, "0")).toBe(false);
  });

  test("edit form keeps pricing fields and warns before a second gateway", () => {
    const gateway = listedModel().gateways[0];
    const html = renderProviders({
      ...listedModel(),
      edit: editFormFor(gateway),
      formError: "Configure input/output prices on the provider Edit form before adding a model.",
    });
    expect(html).toContain('data-testid="ai-providers-edit-input-price-gw-1"');
    expect(html).toContain('data-testid="ai-providers-edit-output-price-gw-1"');
    expect(html).toContain('data-testid="ai-providers-form-error"');
    expect(html).toContain("Configure input/output prices on the provider Edit form before adding a model.");
    expect(html).toContain('data-testid="ai-providers-second-gateway-warning"');
    expect(html).toContain("Unnamed chat completions use the organization default gateway.");
    expect(html).toContain("Send x-envsync-gateway to target a specific provider.");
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
        decision_reason: null,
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
    expect(html).toContain("Estimated cost is not a bill.");
    expect(html).toContain('data-testid="ai-providers-usage-group-by"');
    expect(html).toContain('data-testid="ai-providers-usage-group-model"');
    expect(html).toContain('data-testid="ai-providers-usage-group-day"');
    expect(html).toContain('data-testid="ai-providers-usage-group-identity"');
    expect(html).toContain('data-testid="ai-providers-usage-group-project"');
    expect(html).toContain('data-testid="ai-providers-usage-groups"');
    expect(html).toContain('data-testid="ai-providers-usage-group-row-gpt-4o-mini"');
    expect(html).toContain("120");
    expect(html).toContain("Ada");
    expect(html).toContain('data-testid="ai-providers-usage-row-u-1"');
    expect(html).toContain("stream: true forwards upstream SSE");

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
    expect(empty).toContain("Create your first policy");
    expect(empty).toContain('data-testid="ai-providers-policy-empty"');
    expect(empty).toContain("Connect a provider to route organization traffic through the model proxy.");

    const routes = getWebRoutes(coreWebModules);
    const items = getWebNavItems(coreWebModules);
    expect(routes.some((route) => route.id === "ai-gateway" && route.path === "org/ai-providers")).toBe(true);
    expect(items.some((item) => item.id === "ai-gateway" && item.name === "AI Providers" && item.href === "/org/ai-providers")).toBe(true);
  });

  test("grouped catalog autofills default URL and model", () => {
    const groups = catalogGroups(visibleCatalog([]));
    expect(groups.map((group) => group.id)).toEqual(["ai-providers", "ai-gateways", "self-hosted"]);
    expect(groups[0]?.entries.some((entry) => entry.id === "openai")).toBe(true);
    expect(groups[0]?.entries.some((entry) => entry.id === "bedrock")).toBe(true);
    expect(groups[1]?.entries.some((entry) => entry.id === "openrouter")).toBe(true);
    expect(groups[2]?.entries.some((entry) => entry.id === "ollama")).toBe(true);
    expect(catalogEntry("openai").defaultBaseUrl).toBe("https://api.openai.com/v1");
    expect(catalogEntry("openrouter").defaultBaseUrl).toBe("https://openrouter.ai/api/v1");
    expect(catalogEntry("vercel").defaultBaseUrl).toBe("https://ai-gateway.vercel.sh/v1");
    expect(catalogEntry("ollama").requiresCustomUrl).toBe(true);
    expect(applyProviderDefaults(emptyProviderForm(), "anthropic")).toMatchObject({
      provider: "anthropic",
      model: "claude-3-5-sonnet-latest",
      base_url: "",
    });
    expect(applyProviderDefaults(emptyProviderForm(), "google")).toMatchObject({
      provider: "google",
      base_url: "",
    });
    expect(applyProviderDefaults(emptyProviderForm(), "cohere")).toMatchObject({
      provider: "cohere",
      base_url: "",
    });
    expect(applyProviderDefaults(emptyProviderForm(), "openai")).toMatchObject({
      provider: "openai",
      base_url: "https://api.openai.com/v1",
    });
    expect(applyProviderDefaults(emptyProviderForm(), "ollama")).toMatchObject({
      provider: "ollama",
      model: "llama3.2",
      base_url: "",
    });
    expect(needsCompletedBaseUrl("ollama", "")).toBe(true);
    expect(needsCompletedBaseUrl("anthropic", "")).toBe(true);
    expect(needsCompletedBaseUrl("google", "")).toBe(true);
    expect(needsCompletedBaseUrl("cohere", "")).toBe(true);
    expect(needsCompletedBaseUrl("bedrock", "")).toBe(true);
    expect(needsCompletedBaseUrl("vertex", "")).toBe(true);
    expect(needsCompletedBaseUrl("openai", "")).toBe(false);
    expect(needsCompletedBaseUrl("openai", "https://api.openai.com/v1")).toBe(false);
    expect(catalogHint("anthropic")).toContain("OpenAI-compatible gateway URL");
    expect(catalogHint("anthropic")).toContain("not supported");
    expect(catalogEntry("anthropic").placeholderBaseUrl).toContain("openai-compatible-gateway");
    expect(visibleCatalog([{ provider: "anthropic", base_url: "https://api.anthropic.com" }])
      .find((entry) => entry.id === "anthropic")?.defaultBaseUrl).toBe("");
  });

  test("native non-OpenAI hosts match the parsed hostname, not a URL substring", () => {
    expect(isNativeNonOpenAiHost("https://api.anthropic.com")).toBe(true);
    expect(isNativeNonOpenAiHost("https://api.anthropic.com/v1")).toBe(true);
    expect(isNativeNonOpenAiHost("HTTPS://API.ANTHROPIC.COM/v1")).toBe(true);
    expect(isNativeNonOpenAiHost("https://foo.api.anthropic.com/v1")).toBe(true);
    expect(isNativeNonOpenAiHost("api.anthropic.com")).toBe(true);
    expect(isNativeNonOpenAiHost("https://generativelanguage.googleapis.com/v1beta")).toBe(true);
    expect(isNativeNonOpenAiHost("https://api.cohere.ai/v1")).toBe(true);
    expect(isNativeNonOpenAiHost("https://api.cohere.com/v1")).toBe(true);

    expect(isNativeNonOpenAiHost("https://evil.example/api.anthropic.com")).toBe(false);
    expect(isNativeNonOpenAiHost("https://api.anthropic.com.evil.example")).toBe(false);
    expect(isNativeNonOpenAiHost("https://api.anthropic.com@evil.example")).toBe(false);
    expect(isNativeNonOpenAiHost("https://evil.example/?next=generativelanguage.googleapis.com")).toBe(false);
    expect(isNativeNonOpenAiHost("https://api.cohere.com.evil.example/v1")).toBe(false);

    expect(isNativeNonOpenAiHost("https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1")).toBe(false);
    expect(isNativeNonOpenAiHost("https://us-central1-aiplatform.googleapis.com/v1/projects/PROJECT_ID/locations/us-central1/endpoints/openapi")).toBe(false);
    expect(isNativeNonOpenAiHost("https://api.openai.com/v1")).toBe(false);
    expect(isNativeNonOpenAiHost("")).toBe(false);
  });

  test("connect payload stays compatible and only sends base_url when set", () => {
    const html = renderProviders(listedModel());
    expect(html).toContain('data-testid="ai-providers-connect-grid"');
    expect(html).toContain("sm:grid-cols-2");
    expect(html).toContain('data-testid="ai-providers-catalog"');
    expect(html).toContain('data-testid="ai-providers-catalog-openai"');
    expect(html).toContain('data-testid="ai-providers-base-url"');

    const withoutUrl = connectGatewayBody({
      name: "OpenAI",
      provider: "openai",
      model: "gpt-4o-mini",
      daily_spend_cap: "40",
      provider_key: SENTINEL,
    });
    expect("base_url" in withoutUrl).toBe(false);
    expect(withoutUrl.allowed_models).toEqual(["gpt-4o-mini"]);
    expect(withoutUrl.prices).toEqual([{ model: "gpt-4o-mini", input_per_million: 0, output_per_million: 0 }]);
    expect(withoutUrl.auth_group).toBe(null);
    expect(withoutUrl.step_up_required).toBe(false);
    expect(withoutUrl.app_id).toBe(null);

    const withUrl = connectGatewayBody({
      name: "OpenAI",
      provider: "openai",
      model: "gpt-4o-mini",
      daily_spend_cap: "40",
      provider_key: SENTINEL,
      base_url: "https://api.openai.com/v1",
      input_per_million: "5",
      output_per_million: "15",
    });
    expect(withUrl.base_url).toBe("https://api.openai.com/v1");
    expect(withUrl.prices).toEqual([{ model: "gpt-4o-mini", input_per_million: 5, output_per_million: 15 }]);
  });

  test("provider key is masked with an accessible show toggle", () => {
    const html = renderProviders(listedModel());
    const key = html.match(/<input[^>]*data-testid="ai-providers-connect-key"[^>]*>/)?.[0] ?? "";
    expect(key).toContain('type="password"');
    expect(key).toContain('value=""');
    expect(html).toContain('data-testid="ai-providers-connect-key-toggle"');
    expect(html).toContain('aria-label="Show provider key"');
  });

  test("routing plane nodes and edges follow page state and highlight a selected route", () => {
    const html = renderProviders(listedModel());
    expect(html).toContain('data-testid="traffic-routing-plane"');
    expect(html).toContain('data-testid="traffic-routing-plane-caption"');
    expect(html).toContain("Live visualization of connected providers");
    expect(html).toContain("does not persist a route");
    expect(html).toContain('data-testid="plane-node-source-users"');
    expect(html).toContain('data-testid="plane-node-source-agents"');
    expect(html).toContain('data-testid="plane-node-source-threads"');
    expect(html).toContain('data-testid="plane-node-route-gw-1"');
    expect(html).toContain('data-testid="plane-node-target-gw-1"');
    expect(html).toContain("$25/d cap");

    const graph = buildTrafficPlane({
      gateways: listedModel().gateways,
      live: { roleCount: 4, agentCount: 2, threadCount: 3, connectors: [] },
    });
    expect(graph.sources[0]?.sublabel).toBe("4");
    expect(graph.routes).toHaveLength(1);
    expect(graph.targets[0]?.label).toBe("OpenAI");
    const selected = highlightedPlaneIds(graph, "route-gw-1");
    expect(selected.nodes.has("source-users")).toBe(true);
    expect(selected.nodes.has("target-gw-1")).toBe(true);
    expect(selected.edges.size).toBeGreaterThan(0);
    const empty = buildTrafficPlane({ gateways: [] });
    expect(empty.routes[0]?.id).toBe("route-empty");
    expect(empty.sources).toHaveLength(3);
    expect(planeReadout(empty, null, [])).toContain("Connect a provider");
    const withConnectors = buildTrafficPlane({
      gateways: listedModel().gateways,
      live: {
        roleCount: 1,
        agentCount: 1,
        threadCount: 1,
        connectors: [{ id: "mcp-1", name: "GitHub", logoUrl: "/logos/connectors/github.svg" }],
      },
    });
    expect(withConnectors.targets.map((node) => node.id)).toEqual(["target-gw-1"]);
    expect(withConnectors.targets.some((node) => node.id === "target-connector-mcp-1")).toBe(false);
    expect(withConnectors.edges.some((edge) => edge.to === "target-connector-mcp-1")).toBe(false);
    expect(withConnectors.sources.find((node) => node.id === "source-agents")?.routeIds).not.toContain("mcp-1");
    const agentHighlight = highlightedPlaneIds(withConnectors, "source-agents");
    expect(agentHighlight.nodes.has("target-connector-mcp-1")).toBe(false);
    expect(agentHighlight.nodes.has("target-gw-1")).toBe(true);
    expect(compactCapLabel("0.001")).toBe("<$0.01/d cap");
    expect(compactCapLabel("25.000000")).toBe("$25/d cap");
    expect(catalogEntry("bedrock").placeholderBaseUrl).toContain("/openai/v1");
    expect(catalogEntry("cloudflare").placeholderBaseUrl).toContain("/compat");
    expect(togglePlaneSelection("route-gw-1", "route-gw-1")).toBe(null);
    expect(togglePlaneSelection(null, "route-gw-1")).toBe("route-gw-1");

    const highlightedHtml = renderProviders(listedModel(), "route-gw-1");
    expect(highlightedHtml).toContain('data-testid="plane-readout"');
    expect(highlightedHtml).toContain('data-testid="plane-edge-edge-source-users-route-gw-1"');
    expect(highlightedHtml).toContain('aria-pressed="true"');

    const withPolicies = buildTrafficPlane({
      gateways: listedModel().gateways,
      policies: [samplePolicy()],
    });
    expect(withPolicies.routes[0]?.id).toBe("route-pol-1");
    expect(withPolicies.routes[0]?.label).toBe("Engineering budget");
    expect(withPolicies.edges.some((edge) => edge.from === "source-users" && edge.to === "route-pol-1")).toBe(true);
    const policyHtml = renderProviders(listedModel({ policies: [samplePolicy()] }));
    expect(policyHtml).toContain('data-testid="plane-node-route-pol-1"');
    expect(policyHtml.includes('data-testid="plane-node-route-gw-1"')).toBe(false);
  });

  test("access log empty state and spend-cap denial styling", () => {
    const empty = renderProviders(listedModel({ records: [], usage: null }));
    expect(empty).toContain("No usage recorded yet.");
    expect(empty).toContain('data-testid="ai-providers-usage-empty"');

    const denied = {
      id: "u-deny",
      gateway_id: "gw-1",
      identity_type: "user",
      identity_label: "Ada",
      provider: "openai",
      model: "gpt-4o-mini",
      input_tokens: 0,
      output_tokens: 0,
      status: "denied",
      decision_reason: "spend_cap_exceeded",
      estimated_cost: "0.000000",
      created_at: "2026-12-28T00:00:00.000Z",
    };
    expect(accessLogStatusLabel(denied)).toBe("Daily spend cap exceeded");
    expect(accessLogTone(denied)).toBe("denied");
    const html = renderProviders(listedModel({ records: [denied], policies: [samplePolicy()] }));
    expect(html).toContain('data-testid="ai-providers-usage-row-u-deny"');
    expect(html).toContain("Daily spend cap exceeded");
    expect(html).toContain('data-tone="denied"');
    expect(html).toContain('data-testid="ai-providers-policy-pol-1"');
    expect(html).toContain("Search by name or description");
    expect(html).toContain("PII redact");
    expect(html).toContain("Prompt capture 30d");
    expect(html).toContain("50k tokens");
    expect(html.includes("not stored")).toBe(false);
    const policies = routePoliciesFromApi({
      policies: [samplePolicy()],
      gateways: listedModel().gateways,
      records: [denied],
    });
    expect(filterPolicies(policies, "engineering")).toHaveLength(1);
    expect(filterPolicies(policies, "missing")).toHaveLength(0);

    expect(accessLogStatusLabel({ status: "denied", decision_reason: "budget_limit_exceeded" })).toBe("Budget limit exceeded");
    expect(accessLogStatusLabel({ status: "denied", decision_reason: "token_limit_exceeded" })).toBe("Token limit exceeded");
    expect(accessLogStatusLabel({ status: "denied", decision_reason: "pii_detected" })).toBe("PII blocked");
    expect(accessLogStatusLabel({ status: "denied", decision_reason: "model_not_allowed" })).toBe("Model not allowed");
    expect(accessLogTone({ status: "denied", decision_reason: "budget_limit_exceeded" })).toBe("denied");
    expect(accessLogTone({ status: "denied", decision_reason: "pii_detected" })).toBe("denied");

    const budgetDenied = { ...denied, id: "u-budget", decision_reason: "budget_limit_exceeded" };
    const tokenDenied = { ...denied, id: "u-token", decision_reason: "token_limit_exceeded" };
    const piiDenied = { ...denied, id: "u-pii", decision_reason: "pii_detected" };
    const deniedHtml = renderProviders(listedModel({
      policies: [samplePolicy()],
      records: [budgetDenied, tokenDenied, piiDenied],
    }));
    expect(deniedHtml).toContain("Budget limit exceeded");
    expect(deniedHtml).toContain("Token limit exceeded");
    expect(deniedHtml).toContain("PII blocked");
  });

  test("policy draft maps to a write body and drops key material from API rows", () => {
    expect(AI_POLICIES_PATH).toBe("/api/ai/policies");
    const draft = emptyPolicyDraft(listedModel().gateways[0]);
    expect(policyWriteFromDraft(draft)).toEqual({ ok: false, error: "Enter a policy name." });
    const named = { ...draft, name: "Eng cap", groupBudget: "40", individualTokens: "5000", models: "gpt-4o-mini" };
    const written = policyWriteFromDraft(named);
    expect(written.ok).toBe(true);
    if (written.ok === false) throw new Error("expected write body");
    expect(written.body.gateway_id).toBe("gw-1");
    expect(written.body.group_budget_limit).toBe(40);
    expect(written.body.individual_token_limit).toBe(5000);
    expect(written.body.allowed_models).toEqual(["gpt-4o-mini"]);
    expect(written.body.pii_redaction_enabled).toBe(false);
    expect(policyWriteFromDraft({ ...named, sourceScope: "roles", sourceIds: [] })).toEqual({
      ok: false,
      error: "Select at least one role or agent for this source.",
    });

    const fromStored = draftFromPolicy(samplePolicy(), listedModel().gateways[0]);
    expect(fromStored.name).toBe("Engineering budget");
    expect(fromStored.piiRedactionEnabled).toBe(true);
    const saved = policyWriteFromDraft(fromStored);
    expect(saved.ok).toBe(true);

    const unconstrained = draftFromPolicy(
      samplePolicy({ allowed_models: [] }),
      listedModel().gateways[0],
    );
    expect(unconstrained.models).toBe("");
    const unconstrainedWrite = policyWriteFromDraft({ ...unconstrained, name: "Open models" });
    expect(unconstrainedWrite.ok).toBe(true);
    if (unconstrainedWrite.ok === false) throw new Error("expected write body");
    expect(unconstrainedWrite.body.allowed_models).toEqual([]);

    const secret = "sk-sentinel-policy-key";
    const mapped = policyFromApi({
      ...samplePolicy(),
      provider_key: secret,
      key: secret,
      token: secret,
    });
    expect(mapped?.id).toBe("pol-1");
    expect(mapped?.enabled).toBe(true);
    expect(JSON.stringify(mapped).includes(secret)).toBe(false);
  });

  test("connect and edit keep auth group, step-up, app id, default gateway, and allowlist", () => {
    expect(AI_GATEWAY_ALLOWLIST_PATH).toBe("/api/ai/gateways/allowlist");
    const parsed = orgGatewayFromApi({
      id: "gw-scoped",
      name: "Scoped",
      provider: "openai",
      allowed_models: ["gpt-4o-mini"],
      daily_spend_cap: "25",
      key_hint: "only",
      auth_group: "manager",
      step_up_required: true,
      app_id: "proj-1",
      is_default: true,
      provider_key: SENTINEL,
    });
    expect(parsed).toMatchObject({
      auth_group: "manager",
      step_up_required: true,
      app_id: "proj-1",
      is_default: true,
    });
    expect(JSON.stringify(parsed).includes(SENTINEL)).toBe(false);

    const created = connectGatewayBody({
      name: "Scoped",
      provider: "openai",
      model: "gpt-4o-mini",
      daily_spend_cap: "25",
      provider_key: SENTINEL,
      input_per_million: "5",
      output_per_million: "15",
      auth_group: "manager",
      step_up_required: true,
      app_id: "proj-1",
    });
    expect(created.auth_group).toBe("manager");
    expect(created.step_up_required).toBe(true);
    expect(created.app_id).toBe("proj-1");

    const gateway = sampleOrgGateway({
      auth_group: "manager",
      step_up_required: true,
      app_id: "proj-1",
      is_default: false,
    });
    expect(gatewayPatchFromEdit({
      gateway,
      model: editFormFor(gateway).model,
      daily_spend_cap: gateway.daily_spend_cap ?? "",
      provider_key: "",
      auth_group: "",
      step_up_required: false,
      app_id: "",
    })).toEqual({
      ok: true,
      patch: { auth_group: null, step_up_required: false, app_id: null },
    });

    const html = renderProviders(listedModel({
      gateways: [
        sampleOrgGateway({ is_default: true }),
        sampleOrgGateway({ id: "gw-2", name: "Secondary", is_default: false }),
      ],
      allowlist: ["ollama.internal"],
      projects: [{ id: "proj-1", name: "Billing" }],
      live: {
        ...initialAiProvidersModel().live,
        roles: [{ id: "role-1", name: "manager" }],
      },
    }));
    expect(html).toContain('data-testid="ai-providers-default-gw-1"');
    expect(html).toContain('data-testid="ai-providers-set-default-gw-2"');
    expect(html.includes('data-testid="ai-providers-set-default-gw-1"')).toBe(false);
    expect(html).toContain('data-testid="ai-providers-allowlist-host"');
    expect(html).toContain('data-testid="ai-providers-allowlist-add"');
    expect(html).toContain('data-testid="ai-providers-allowlist-row-ollama.internal"');
    expect(html).toContain('data-testid="ai-providers-allowlist-remove-ollama.internal"');
    expect(html).toContain("manager");
    expect(html).toContain("Billing");
    expect(html.includes(SENTINEL)).toBe(false);
  });
});
