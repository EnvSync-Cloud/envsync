import type { AiProviderCatalogEntry } from "@/api/byok-agent.api";

export type ProviderCatalogGroupId = "ai-providers" | "ai-gateways" | "self-hosted";

export type GroupedProvider = {
  id: string;
  label: string;
  group: ProviderCatalogGroupId;
  defaultBaseUrl: string;
  placeholderBaseUrl: string;
  defaultModel: string;
  logoUrl: string | null;
  requiresCustomUrl: boolean;
  /** Native vendor APIs are not implemented; Connect must supply an OpenAI-compat URL. */
  requiresOpenAiCompatGateway: boolean;
};

export const PROVIDER_GROUP_LABELS: Record<ProviderCatalogGroupId, string> = {
  "ai-providers": "AI Providers",
  "ai-gateways": "AI Gateways",
  "self-hosted": "Self-Hosted",
};

const LOGO = (slug: string) => `/logos/connectors/${slug}.svg`;
const OPENAI_COMPAT_GATEWAY_PLACEHOLDER = "https://your-openai-compatible-gateway.example/v1";

export const GROUPED_PROVIDER_CATALOG: GroupedProvider[] = [
  {
    id: "openai",
    label: "OpenAI",
    group: "ai-providers",
    defaultBaseUrl: "https://api.openai.com/v1",
    placeholderBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    logoUrl: LOGO("openai"),
    requiresCustomUrl: false,
    requiresOpenAiCompatGateway: false,
  },
  {
    id: "anthropic",
    label: "Anthropic",
    group: "ai-providers",
    defaultBaseUrl: "",
    placeholderBaseUrl: OPENAI_COMPAT_GATEWAY_PLACEHOLDER,
    defaultModel: "claude-3-5-sonnet-latest",
    logoUrl: LOGO("anthropic"),
    requiresCustomUrl: true,
    requiresOpenAiCompatGateway: true,
  },
  {
    id: "bedrock",
    label: "Amazon Bedrock",
    group: "ai-providers",
    defaultBaseUrl: "",
    placeholderBaseUrl: "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1",
    defaultModel: "anthropic.claude-3-5-sonnet-20241022-v2:0",
    logoUrl: LOGO("bedrock"),
    requiresCustomUrl: true,
    requiresOpenAiCompatGateway: true,
  },
  {
    id: "vertex",
    label: "Google Vertex AI",
    group: "ai-providers",
    defaultBaseUrl: "",
    placeholderBaseUrl: "https://us-central1-aiplatform.googleapis.com/v1/projects/PROJECT_ID/locations/us-central1/endpoints/openapi",
    defaultModel: "gemini-1.5-flash",
    logoUrl: LOGO("vertex"),
    requiresCustomUrl: true,
    requiresOpenAiCompatGateway: true,
  },
  {
    id: "google",
    label: "Google Gemini",
    group: "ai-providers",
    defaultBaseUrl: "",
    placeholderBaseUrl: OPENAI_COMPAT_GATEWAY_PLACEHOLDER,
    defaultModel: "gemini-2.0-flash",
    logoUrl: LOGO("google"),
    requiresCustomUrl: true,
    requiresOpenAiCompatGateway: true,
  },
  {
    id: "mistral",
    label: "Mistral",
    group: "ai-providers",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    placeholderBaseUrl: "https://api.mistral.ai/v1",
    defaultModel: "mistral-small-latest",
    logoUrl: LOGO("mistral"),
    requiresCustomUrl: false,
    requiresOpenAiCompatGateway: false,
  },
  {
    id: "cohere",
    label: "Cohere",
    group: "ai-providers",
    defaultBaseUrl: "",
    placeholderBaseUrl: OPENAI_COMPAT_GATEWAY_PLACEHOLDER,
    defaultModel: "command-r",
    logoUrl: LOGO("cohere"),
    requiresCustomUrl: true,
    requiresOpenAiCompatGateway: true,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    group: "ai-gateways",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    placeholderBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    logoUrl: LOGO("openrouter"),
    requiresCustomUrl: false,
    requiresOpenAiCompatGateway: false,
  },
  {
    id: "litellm",
    label: "LiteLLM",
    group: "ai-gateways",
    defaultBaseUrl: "",
    placeholderBaseUrl: "https://litellm.example.com/v1",
    defaultModel: "gpt-4o-mini",
    logoUrl: LOGO("litellm"),
    requiresCustomUrl: true,
    requiresOpenAiCompatGateway: false,
  },
  {
    id: "cloudflare",
    label: "Cloudflare AI Gateway",
    group: "ai-gateways",
    defaultBaseUrl: "",
    placeholderBaseUrl: "https://gateway.ai.cloudflare.com/v1/account/gateway/compat",
    defaultModel: "@cf/meta/llama-3.1-8b-instruct",
    logoUrl: LOGO("cloudflare"),
    requiresCustomUrl: true,
    requiresOpenAiCompatGateway: false,
  },
  {
    id: "vercel",
    label: "Vercel AI Gateway",
    group: "ai-gateways",
    defaultBaseUrl: "https://ai-gateway.vercel.sh/v1",
    placeholderBaseUrl: "https://ai-gateway.vercel.sh/v1",
    defaultModel: "openai/gpt-4o-mini",
    logoUrl: LOGO("vercel"),
    requiresCustomUrl: false,
    requiresOpenAiCompatGateway: false,
  },
  {
    id: "ollama",
    label: "Ollama",
    group: "self-hosted",
    defaultBaseUrl: "",
    placeholderBaseUrl: "https://ollama.example.com/v1",
    defaultModel: "llama3.2",
    logoUrl: LOGO("ollama"),
    requiresCustomUrl: true,
    requiresOpenAiCompatGateway: false,
  },
  {
    id: "vllm",
    label: "vLLM",
    group: "self-hosted",
    defaultBaseUrl: "",
    placeholderBaseUrl: "https://vllm.example.com/v1",
    defaultModel: "meta-llama/Llama-3.1-8B-Instruct",
    logoUrl: LOGO("vllm"),
    requiresCustomUrl: true,
    requiresOpenAiCompatGateway: false,
  },
  {
    id: "openai-compatible",
    label: "Any OpenAI-compatible endpoint",
    group: "self-hosted",
    defaultBaseUrl: "",
    placeholderBaseUrl: "https://llm.example.com/v1",
    defaultModel: "gpt-4o-mini",
    logoUrl: null,
    requiresCustomUrl: true,
    requiresOpenAiCompatGateway: false,
  },
];

const byId = new Map(GROUPED_PROVIDER_CATALOG.map((entry) => [entry.id, entry]));

export function catalogEntry(provider: string): GroupedProvider {
  const known = byId.get(provider);
  if (known) return known;
  return {
    id: provider,
    label: providerLabel(provider),
    group: "self-hosted",
    defaultBaseUrl: "",
    placeholderBaseUrl: "https://your-host.example/v1",
    defaultModel: "gpt-4o-mini",
    logoUrl: providerLogoUrl(provider),
    requiresCustomUrl: true,
    requiresOpenAiCompatGateway: false,
  };
}

const NATIVE_NON_OPENAI_HOSTS = [
  "api.anthropic.com",
  "generativelanguage.googleapis.com",
  "api.cohere.ai",
  "api.cohere.com",
] as const;

function hostnameOf(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  const candidates = [value];
  if (value.startsWith("//")) candidates.push(`https:${value}`);
  else if (!/^https?:\/\//i.test(value)) candidates.push(`https://${value}`);
  for (const candidate of candidates) {
    try {
      const hostname = new URL(candidate).hostname.toLowerCase();
      if (!hostname) continue;
      return hostname.endsWith(".") ? hostname.slice(0, -1) : hostname;
    } catch {
      // Try the next form (bare host, scheme-relative URL).
    }
  }
  return null;
}

function hostMatches(hostname: string, expected: string): boolean {
  return hostname === expected || hostname.endsWith("." + expected);
}

/** Native vendor hosts the model proxy cannot call as OpenAI chat completions. */
export function isNativeNonOpenAiHost(url: string): boolean {
  const hostname = hostnameOf(url);
  if (!hostname) return false;
  return NATIVE_NON_OPENAI_HOSTS.some((expected) => hostMatches(hostname, expected));
}

export function providerLabel(provider: string): string {
  return byId.get(provider)?.label ?? provider;
}

export function providerLogoUrl(provider: string): string | null {
  const known = byId.get(provider);
  if (known) return known.logoUrl;
  if (/^[a-z0-9-]+$/.test(provider)) return `/logos/connectors/${provider}.svg`;
  return null;
}

export const FALLBACK_AI_PROVIDERS: AiProviderCatalogEntry[] = GROUPED_PROVIDER_CATALOG.map((entry) => ({
  provider: entry.id,
  base_url: entry.defaultBaseUrl,
}));

export function visibleCatalog(apiProviders: AiProviderCatalogEntry[]): GroupedProvider[] {
  const overlay = new Map(apiProviders.map((row) => [row.provider, row.base_url]));
  const seen = new Set<string>();
  const rows: GroupedProvider[] = GROUPED_PROVIDER_CATALOG.map((entry) => {
    seen.add(entry.id);
    const apiUrl = overlay.get(entry.id);
    if (entry.requiresOpenAiCompatGateway && apiUrl && isNativeNonOpenAiHost(apiUrl)) {
      return entry;
    }
    if (apiUrl && !entry.defaultBaseUrl) {
      return { ...entry, defaultBaseUrl: apiUrl, requiresCustomUrl: false };
    }
    if (apiUrl && entry.defaultBaseUrl && apiUrl !== entry.defaultBaseUrl) {
      return { ...entry, defaultBaseUrl: apiUrl };
    }
    return entry;
  });
  for (const row of apiProviders) {
    if (seen.has(row.provider)) continue;
    seen.add(row.provider);
    rows.push(catalogEntry(row.provider));
  }
  return rows;
}

export function catalogGroups(entries: GroupedProvider[]): Array<{
  id: ProviderCatalogGroupId;
  label: string;
  entries: GroupedProvider[];
}> {
  const groups: ProviderCatalogGroupId[] = ["ai-providers", "ai-gateways", "self-hosted"];
  return groups.map((id) => ({
    id,
    label: PROVIDER_GROUP_LABELS[id],
    entries: entries.filter((entry) => entry.group === id),
  })).filter((group) => group.entries.length > 0);
}

/** Selecting a catalog row fills a default upstream URL and model. Both stay editable. */
export function applyProviderDefaults<T extends { provider: string; model: string; base_url: string }>(
  form: T,
  provider: string,
): T {
  const entry = catalogEntry(provider);
  return {
    ...form,
    provider,
    model: entry.defaultModel,
    base_url: entry.defaultBaseUrl,
  };
}

export function needsCompletedBaseUrl(provider: string, baseUrl: string): boolean {
  return catalogEntry(provider).requiresCustomUrl && !baseUrl.trim();
}

export function catalogHint(provider: string): string {
  const entry = catalogEntry(provider);
  if (entry.requiresOpenAiCompatGateway) {
    return "Requires an OpenAI-compatible gateway URL. Native Anthropic, Gemini, Cohere, Bedrock, and Vertex APIs are not supported. Private hosts must be allowlisted.";
  }
  if (entry.requiresCustomUrl) {
    return "OpenAI-compatible https /v1 (or vendor compat path). Private hosts must be allowlisted.";
  }
  return `Default upstream ${entry.defaultBaseUrl}`;
}
