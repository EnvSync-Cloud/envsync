export type Maker = {
  /** The API's own id for it. */
  id: string;
  name: string;
  group: "Model company" | "Gateway" | "On your own servers";
  /** Empty when only the person connecting it knows the address. */
  url: string;
  example: string;
  note?: string;
};

const NOT_YET = "Needs an address that works like OpenAI's. Its own API isn't supported yet.";
const COMPANY = "Model company";
const GATEWAY = "Gateway";
const OWN = "On your own servers";

export const MAKERS: Maker[] = [
  { id: "openai", name: "OpenAI", group: COMPANY, url: "https://api.openai.com/v1", example: "" },
  { id: "mistral", name: "Mistral", group: COMPANY, url: "https://api.mistral.ai/v1", example: "" },
  {
    id: "anthropic",
    name: "Anthropic",
    group: COMPANY,
    url: "https://api.anthropic.com",
    example: "",
    note: "Works for tools that speak to Claude, like Claude Code. Threads can't use it.",
  },
  { id: "google", name: "Google Gemini", group: COMPANY, url: "", example: "https://your-gateway.example/v1", note: NOT_YET },
  { id: "cohere", name: "Cohere", group: COMPANY, url: "", example: "https://your-gateway.example/v1", note: NOT_YET },
  {
    id: "bedrock",
    name: "Amazon Bedrock",
    group: COMPANY,
    url: "",
    example: "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1",
    note: NOT_YET,
  },
  {
    id: "vertex",
    name: "Google Vertex AI",
    group: COMPANY,
    url: "",
    example: "https://us-central1-aiplatform.googleapis.com/v1/…/openapi",
    note: NOT_YET,
  },
  { id: "openrouter", name: "OpenRouter", group: GATEWAY, url: "https://openrouter.ai/api/v1", example: "" },
  { id: "vercel", name: "Vercel AI Gateway", group: GATEWAY, url: "https://ai-gateway.vercel.sh/v1", example: "" },
  {
    id: "cloudflare",
    name: "Cloudflare AI Gateway",
    group: GATEWAY,
    url: "",
    example: "https://gateway.ai.cloudflare.com/v1/account/gateway/compat",
  },
  { id: "litellm", name: "LiteLLM", group: GATEWAY, url: "", example: "https://litellm.company.com/v1" },
  { id: "ollama", name: "Ollama", group: OWN, url: "", example: "https://ollama.company.com/v1" },
  { id: "vllm", name: "vLLM", group: OWN, url: "", example: "https://vllm.company.com/v1" },
  { id: "openai-compatible", name: "Another one", group: OWN, url: "", example: "https://llm.company.com/v1" },
];

export const makerName = (id: string) => MAKERS.find((one) => one.id === id)?.name ?? id;

/** Anthropic's own API speaks another language than the one threads use. */
export const worksInThreads = (address: string | null) => !/^https?:\/\/api\.anthropic\.com/.test(address ?? "");

export const hostOf = (address: string) => {
  try {
    return new URL(address.trim()).hostname;
  } catch {
    return "";
  }
};
