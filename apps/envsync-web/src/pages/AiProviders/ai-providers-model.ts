import type {
  AiProviderCatalogEntry,
  AiUsageRecord,
  AiUsageReport,
  OrgAiGateway,
} from "@/api/byok-agent.api";
import { AI_CHAT_COMPLETIONS_PATH } from "@/api/byok-agent.api";

export type AiProvidersState = "loading" | "ready" | "error" | "permission";

export type AiProviderForm = {
  name: string;
  provider: string;
  model: string;
  daily_spend_cap: string;
  provider_key: string;
};

export type AiProviderEditForm = {
  id: string;
  model: string;
  daily_spend_cap: string;
  provider_key: string;
};

export type AiProvidersModel = {
  state: AiProvidersState;
  canManage: boolean;
  gateways: OrgAiGateway[];
  providers: AiProviderCatalogEntry[];
  form: AiProviderForm;
  edit: AiProviderEditForm | null;
  errorDetail: string | null;
  usage: AiUsageReport | null;
  records: AiUsageRecord[];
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

export const FALLBACK_AI_PROVIDERS: AiProviderCatalogEntry[] = [
  { provider: "openai", base_url: "https://api.openai.com/v1" },
  { provider: "anthropic", base_url: "https://api.anthropic.com" },
  { provider: "mistral", base_url: "https://api.mistral.ai/v1" },
  { provider: "cohere", base_url: "https://api.cohere.ai/v2" },
  { provider: "google", base_url: "https://generativelanguage.googleapis.com/v1beta" },
];

export function emptyProviderForm(): AiProviderForm {
  return {
    name: "Organization model",
    provider: "openai",
    model: "gpt-4o-mini",
    daily_spend_cap: "25",
    provider_key: "",
  };
}

export function initialAiProvidersModel(): AiProvidersModel {
  return {
    state: "loading",
    canManage: false,
    gateways: [],
    providers: FALLBACK_AI_PROVIDERS,
    form: emptyProviderForm(),
    edit: null,
    errorDetail: null,
    usage: null,
    records: [],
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
  };
}

export function parseAllowedModels(value: string): string[] {
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

/** PATCH body for an edit/rotate. Omit prices and any field the manager did not change. */
export function gatewayPatchFromEdit(input: {
  gateway: OrgAiGateway;
  model: string;
  daily_spend_cap: string;
  provider_key: string;
}): {
  allowed_models?: string[];
  daily_spend_cap?: string;
  provider_key?: string;
} {
  const patch: {
    allowed_models?: string[];
    daily_spend_cap?: string;
    provider_key?: string;
  } = {};
  const models = parseAllowedModels(input.model);
  if (models.length > 0 && models.join("\0") !== input.gateway.allowed_models.join("\0")) {
    patch.allowed_models = models;
  }
  const cap = input.daily_spend_cap.trim();
  const previousCap = (input.gateway.daily_spend_cap ?? "").trim();
  if (cap !== previousCap) patch.daily_spend_cap = cap;
  const key = input.provider_key.trim();
  if (key) patch.provider_key = key;
  return patch;
}

export function modelsLabel(gateway: OrgAiGateway): string {
  return gateway.allowed_models.length > 0 ? gateway.allowed_models.join(", ") : "No models";
}

export function spendCapLabel(gateway: OrgAiGateway): string {
  return gateway.daily_spend_cap ?? "None";
}
