import type {
  AiGatewayPolicy,
  AiProviderCatalogEntry,
  AiUsageRecord,
  AiUsageReport,
  ConnectGatewayBody,
  OrgAiGateway,
} from "@/api/byok-agent.api";
import { AI_CHAT_COMPLETIONS_PATH } from "@/api/byok-agent.api";
import { FALLBACK_AI_PROVIDERS as CATALOG_FALLBACK } from "@/pages/AiProviders/ai-providers-catalog";
import {
  emptyLiveCounts,
  type RoutingLiveCounts,
} from "@/pages/AiProviders/ai-providers-routing";

export type AiProvidersState = "loading" | "ready" | "error" | "permission";

export type AiProviderForm = {
  name: string;
  provider: string;
  model: string;
  daily_spend_cap: string;
  provider_key: string;
  input_per_million: string;
  output_per_million: string;
  base_url: string;
  auth_group: string;
  step_up_required: boolean;
  app_id: string;
};

export type AiProviderEditForm = {
  id: string;
  model: string;
  daily_spend_cap: string;
  provider_key: string;
  input_per_million: string;
  output_per_million: string;
  auth_group: string;
  step_up_required: boolean;
  app_id: string;
};

export type AiProvidersModel = {
  state: AiProvidersState;
  canManage: boolean;
  gateways: OrgAiGateway[];
  policies: AiGatewayPolicy[];
  providers: AiProviderCatalogEntry[];
  form: AiProviderForm;
  edit: AiProviderEditForm | null;
  errorDetail: string | null;
  usage: AiUsageReport | null;
  records: AiUsageRecord[];
  formError: string | null;
  live: RoutingLiveCounts;
  projects: Array<{ id: string; name: string }>;
  allowlist: string[];
  usageGroupBy: "model" | "identity" | "project" | "day";
};

export const MODEL_PROXY_METHOD = "POST";
export const MODEL_PROXY_PATH = AI_CHAT_COMPLETIONS_PATH;
export const MODEL_PROXY_HEADER = "x-envsync-gateway";
export const MODEL_PROXY_AUTH_METHODS = [
  "EnvSync session, JWT, or DPoP",
  "Organization API keys",
  "Service tokens on POST /api/ai/v1/chat/completions",
] as const;

/** Keep header/model values from breaking out of the quoted curl snippet. */
export function snippetSafe(value: string, fallback: string): string {
  const cleaned = value.replace(/[\r\n"'\\$`]/g, "").trim();
  return cleaned || fallback;
}

export function modelProxySnippet(input: { gateway: string; model: string }): string {
  const gateway = snippetSafe(input.gateway, "<gateway-id-or-name>");
  const model = snippetSafe(input.model, "gpt-4o-mini");
  return [
    `curl -sS -X ${MODEL_PROXY_METHOD} "$ENVSYNC_API_BASE${MODEL_PROXY_PATH}" \\`,
    `  -H "Authorization: Bearer $ENVSYNC_TOKEN" \\`,
    `  -H "${MODEL_PROXY_HEADER}: ${gateway}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"model":"${model}","messages":[{"role":"user","content":"ping"}]}'`,
  ].join("\n");
}

export type GatewayPatch = {
  name?: string;
  allowed_models?: string[];
  daily_spend_cap?: string;
  provider_key?: string;
  prices?: ConnectGatewayBody["prices"];
  auth_group?: string | null;
  step_up_required?: boolean;
  app_id?: string | null;
  is_default?: boolean;
};

export type GatewayPatchResult =
  | { ok: true; patch: GatewayPatch }
  | { ok: false; error: string };

export const FALLBACK_AI_PROVIDERS: AiProviderCatalogEntry[] = CATALOG_FALLBACK;

export function emptyProviderForm(): AiProviderForm {
  return {
    name: "Organization model",
    provider: "openai",
    model: "gpt-4o-mini",
    daily_spend_cap: "25",
    provider_key: "",
    input_per_million: "",
    output_per_million: "",
    base_url: "https://api.openai.com/v1",
    auth_group: "",
    step_up_required: false,
    app_id: "",
  };
}

export function initialAiProvidersModel(): AiProvidersModel {
  return {
    state: "loading",
    canManage: false,
    gateways: [],
    policies: [],
    providers: FALLBACK_AI_PROVIDERS,
    form: emptyProviderForm(),
    edit: null,
    errorDetail: null,
    usage: null,
    records: [],
    formError: null,
    live: emptyLiveCounts(),
    projects: [],
    allowlist: [],
    usageGroupBy: "model",
  };
}

export function clearProviderKey(model: AiProvidersModel): AiProvidersModel {
  return {
    ...model,
    form: { ...model.form, provider_key: "" },
    edit: model.edit ? { ...model.edit, provider_key: "" } : null,
  };
}

export function editFormFor(gateway: OrgAiGateway): AiProviderEditForm {
  return {
    id: gateway.id,
    model: gateway.allowed_models.join(", "),
    daily_spend_cap: gateway.daily_spend_cap ?? "",
    provider_key: "",
    input_per_million: "",
    output_per_million: "",
    auth_group: gateway.auth_group ?? "",
    step_up_required: gateway.step_up_required === true,
    app_id: gateway.app_id ?? "",
  };
}

export function parseAllowedModels(value: string): string[] {
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

export function parsePriceRates(
  input: string,
  output: string,
): { input_per_million: number; output_per_million: number } | null {
  const inputText = input.trim();
  const outputText = output.trim();
  if (!inputText || !outputText) return null;
  const inputRate = Number(inputText);
  const outputRate = Number(outputText);
  if (!Number.isFinite(inputRate) || !Number.isFinite(outputRate) || inputRate < 0 || outputRate < 0) {
    return null;
  }
  return { input_per_million: inputRate, output_per_million: outputRate };
}

export function ratesAreZero(rates: { input_per_million: number; output_per_million: number }): boolean {
  return rates.input_per_million === 0 && rates.output_per_million === 0;
}

/** Additional gateways, or a first gateway with a spend cap, must carry a real rate. */
export function connectRequiresRealRates(
  gatewayCount: number,
  dailySpendCap?: string | number | null,
): boolean {
  if (gatewayCount > 0) return true;
  if (dailySpendCap === undefined || dailySpendCap === null || dailySpendCap === "") return false;
  const cap = Number(dailySpendCap);
  return Number.isFinite(cap) && cap > 0;
}

export function mergeGatewayPrices(
  existing: OrgAiGateway["prices"] | undefined,
  added: string[],
  rates: { input_per_million: number; output_per_million: number },
): ConnectGatewayBody["prices"] {
  const rows: ConnectGatewayBody["prices"] = [];
  const seen = new Set<string>();
  for (const row of existing ?? []) {
    if (seen.has(row.model)) continue;
    const inputRate = Number(row.input_per_million);
    const outputRate = Number(row.output_per_million);
    rows.push({
      model: row.model,
      input_per_million: Number.isFinite(inputRate) ? inputRate : 0,
      output_per_million: Number.isFinite(outputRate) ? outputRate : 0,
    });
    seen.add(row.model);
  }
  for (const model of added) {
    if (seen.has(model)) continue;
    rows.push({ model, ...rates });
    seen.add(model);
  }
  return rows;
}

export function applyLoadIfCurrent<T>(
  started: number,
  current: number,
  value: T,
  apply: (value: T) => void,
): boolean {
  if (started !== current) return false;
  apply(value);
  return true;
}

export async function runGatewayUpdate(input: {
  id: string;
  patch: GatewayPatch;
  update: (id: string, patch: GatewayPatch) => Promise<unknown>;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await input.update(input.id, input.patch);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "The provider could not be updated.",
    };
  }
}

export async function runGatewayDelete(input: {
  id: string;
  remove: (id: string) => Promise<void>;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await input.remove(input.id);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "The provider could not be deleted.",
    };
  }
}

export function failedProviderMutation(model: AiProvidersModel, message: string): AiProvidersModel {
  return clearProviderKey({
    ...model,
    state: "error",
    errorDetail: message,
    formError: null,
  });
}

/** PATCH body for an edit/rotate. Omit prices and any field the manager did not change. */
export function gatewayPatchFromEdit(input: {
  gateway: OrgAiGateway;
  model: string;
  daily_spend_cap: string;
  provider_key: string;
  input_per_million?: string;
  output_per_million?: string;
  auth_group?: string;
  step_up_required?: boolean;
  app_id?: string;
}): GatewayPatchResult {
  const patch: GatewayPatch = {};
  const models = parseAllowedModels(input.model);
  const modelsEdited = input.model.trim() !== editFormFor(input.gateway).model;
  if (modelsEdited && models.length === 0) {
    return { ok: false, error: "Enter at least one model." };
  }
  if (modelsEdited && models.join("\0") !== input.gateway.allowed_models.join("\0")) {
    patch.allowed_models = models;
    const previous = new Set(input.gateway.allowed_models);
    const added = models.filter((item) => !previous.has(item));
    const priced = new Set((input.gateway.prices ?? []).map((row) => row.model));
    const unpriced = added.filter((item) => !priced.has(item));
    if (unpriced.length > 0) {
      const rates = parsePriceRates(input.input_per_million ?? "", input.output_per_million ?? "");
      if (!rates) {
        return { ok: false, error: "Configure input/output prices on the provider Edit form before adding a model." };
      }
      if (ratesAreZero(rates)) {
        return { ok: false, error: "Newly added models need a real rate so usage counts toward the spend cap." };
      }
      patch.prices = mergeGatewayPrices(input.gateway.prices, unpriced, rates);
    }
  }
  const cap = input.daily_spend_cap.trim();
  const previousCap = (input.gateway.daily_spend_cap ?? "").trim();
  if (cap !== previousCap) patch.daily_spend_cap = cap;
  const key = input.provider_key.trim();
  if (key) patch.provider_key = key;
  if (input.auth_group !== undefined) {
    const group = input.auth_group.trim();
    const previous = input.gateway.auth_group ?? "";
    if (group !== previous) patch.auth_group = group || null;
  }
  if (input.step_up_required !== undefined && input.step_up_required !== input.gateway.step_up_required) {
    patch.step_up_required = input.step_up_required;
  }
  if (input.app_id !== undefined) {
    const appId = input.app_id.trim();
    const previous = input.gateway.app_id ?? "";
    if (appId !== previous) patch.app_id = appId || null;
  }
  return { ok: true, patch };
}

export function modelsLabel(gateway: OrgAiGateway): string {
  return gateway.allowed_models.length > 0 ? gateway.allowed_models.join(", ") : "No models";
}

export function spendCapLabel(gateway: OrgAiGateway): string {
  return gateway.daily_spend_cap ?? "None";
}
