import type { AiProviderCatalogEntry, OrgAiGateway } from "@/api/byok-agent.api";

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
};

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
    model: gateway.allowed_models[0] ?? "",
    daily_spend_cap: gateway.daily_spend_cap ?? "",
    provider_key: "",
  };
}

export function modelsLabel(gateway: OrgAiGateway): string {
  return gateway.allowed_models.length > 0 ? gateway.allowed_models.join(", ") : "No models";
}

export function spendCapLabel(gateway: OrgAiGateway): string {
  return gateway.daily_spend_cap ?? "None";
}
