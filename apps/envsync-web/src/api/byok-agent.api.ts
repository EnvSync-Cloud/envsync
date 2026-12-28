import { ApiRequestError, apiFetch, apiRequest } from "@/api/base";
import {
  clearConnectKey,
  modelFromProbe,
  toolCardsFromApi,
  type AgentMessage,
  type AgentStreamEvent,
  type AgentThreadCard,
  type AgentWorkspaceModel,
  type ByokProbeBody,
} from "@/pages/Agent/agent-model";

export const AI_GATEWAYS_PATH = "/api/ai/gateways";
export const AI_GATEWAY_PROVIDERS_PATH = "/api/ai/gateways/providers";
export const AI_GATEWAY_ALLOWLIST_PATH = "/api/ai/gateways/allowlist";
export const AI_USAGE_PATH = "/api/ai/usage";
export const AI_USAGE_RECORDS_PATH = "/api/ai/usage/records";
export const AI_POLICIES_PATH = "/api/ai/policies";
export const AI_CHAT_COMPLETIONS_PATH = "/api/ai/v1/chat/completions";
export const BYOK_PROBE_PATH = "/api/ai/agent/probe";
export const BYOK_CONTEXT_PATH = "/api/ai/agent/context";
export const BYOK_CONVERSATIONS_PATH = "/api/ai/agent/conversations";

export type ConnectGatewayBody = {
  name: string;
  provider: string;
  allowed_models: string[];
  provider_key: string;
  daily_spend_cap: string;
  prices: Array<{ model: string; input_per_million: number; output_per_million: number }>;
  base_url?: string;
  auth_group?: string | null;
  step_up_required?: boolean;
  app_id?: string | null;
  is_default?: boolean;
};

/** Body for the existing gateway create route. The sheet must not keep this key. */
export function connectGatewayBody(input: {
  name: string;
  provider: string;
  model: string;
  daily_spend_cap: string;
  provider_key: string;
  input_per_million?: string;
  output_per_million?: string;
  base_url?: string;
  auth_group?: string;
  step_up_required?: boolean;
  app_id?: string;
  is_default?: boolean;
}): ConnectGatewayBody {
  const inputText = input.input_per_million?.trim() ?? "";
  const outputText = input.output_per_million?.trim() ?? "";
  const inputRate = Number(inputText);
  const outputRate = Number(outputText);
  const priced = Boolean(inputText) && Boolean(outputText)
    && Number.isFinite(inputRate) && Number.isFinite(outputRate)
    && inputRate >= 0 && outputRate >= 0;
  const baseUrl = input.base_url?.trim() ?? "";
  const authGroup = input.auth_group?.trim() ?? "";
  const appId = input.app_id?.trim() ?? "";
  return {
    name: input.name,
    provider: input.provider,
    allowed_models: [input.model],
    provider_key: input.provider_key,
    daily_spend_cap: input.daily_spend_cap,
    prices: [{
      model: input.model,
      input_per_million: priced ? inputRate : 0,
      output_per_million: priced ? outputRate : 0,
    }],
    ...(baseUrl ? { base_url: baseUrl } : {}),
    ...(authGroup ? { auth_group: authGroup } : { auth_group: null }),
    step_up_required: input.step_up_required === true,
    ...(appId ? { app_id: appId } : { app_id: null }),
    ...(input.is_default === true ? { is_default: true } : {}),
  };
}

export async function connectGateway(body: ConnectGatewayBody) {
  return apiRequest(AI_GATEWAYS_PATH, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function gatewayIdFromCreate(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const nested = row.gateway;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const id = (nested as Record<string, unknown>).id;
    if (typeof id === "string" && id.trim()) return id;
  }
  if (typeof row.id === "string" && row.id.trim()) return row.id;
  return null;
}

export function connectProbeWarning(probed: Pick<AgentWorkspaceModel, "probeOk" | "state">): string | null {
  if (probed.probeOk) return null;
  if (probed.state === "permission" || probed.state === "no-key" || probed.state === "empty") return null;
  if (probed.state === "invalid-key") {
    return "The upstream rejected this key. The gateway is saved. EnvSync still calls OpenAI-compatible chat completions on that URL.";
  }
  return "The OpenAI-compatible connection probe failed. The gateway is saved. Confirm the URL serves GET /models and POST /chat/completions.";
}

export type OrgAiGatewayPrice = {
  model: string;
  input_per_million: string;
  output_per_million: string;
};

export type OrgAiGateway = {
  id: string;
  name: string;
  provider: string;
  allowed_models: string[];
  daily_spend_cap: string | null;
  key_hint: string | null;
  prices: OrgAiGatewayPrice[];
  base_url: string | null;
  auth_group: string | null;
  step_up_required: boolean;
  app_id: string | null;
  is_default: boolean;
};

export type AiProviderCatalogEntry = {
  provider: string;
  base_url: string;
};

/** Public gateway fields only. Provider keys are dropped even if a payload includes them. */
export function orgGatewayFromApi(value: unknown): OrgAiGateway | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.name !== "string") return null;
  const models = Array.isArray(row.allowed_models)
    ? row.allowed_models.filter((item): item is string => typeof item === "string")
    : [];
  const prices = Array.isArray(row.prices)
    ? row.prices.flatMap((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const price = item as Record<string, unknown>;
      if (typeof price.model !== "string" || !price.model.trim()) return [];
      return [{
        model: price.model,
        input_per_million: String(price.input_per_million ?? "0"),
        output_per_million: String(price.output_per_million ?? "0"),
      }];
    })
    : [];
  return {
    id: row.id,
    name: row.name,
    provider: typeof row.provider === "string" ? row.provider : "",
    allowed_models: models,
    daily_spend_cap: row.daily_spend_cap == null ? null : String(row.daily_spend_cap),
    key_hint: typeof row.key_hint === "string" ? row.key_hint : null,
    prices,
    base_url: typeof row.base_url === "string" && row.base_url.trim() ? row.base_url : null,
    auth_group: typeof row.auth_group === "string" && row.auth_group.trim() ? row.auth_group : null,
    step_up_required: row.step_up_required === true,
    app_id: typeof row.app_id === "string" && row.app_id.trim() ? row.app_id : null,
    is_default: row.is_default === true,
  };
}

export async function listOrgGateways(): Promise<OrgAiGateway[]> {
  const body = await apiRequest<{ gateways?: unknown[] }>(AI_GATEWAYS_PATH);
  return (body?.gateways ?? []).flatMap((item) => {
    const gateway = orgGatewayFromApi(item);
    return gateway ? [gateway] : [];
  });
}

export async function listGatewayProviders(): Promise<AiProviderCatalogEntry[]> {
  const body = await apiRequest<{ providers?: unknown[] }>(AI_GATEWAY_PROVIDERS_PATH);
  return (body?.providers ?? []).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.provider !== "string") return [];
    return [{
      provider: row.provider,
      base_url: typeof row.base_url === "string" ? row.base_url : "",
    }];
  });
}

export async function updateGateway(
  id: string,
  body: {
    name?: string;
    allowed_models?: string[];
    daily_spend_cap?: string;
    provider_key?: string;
    prices?: ConnectGatewayBody["prices"];
    auth_group?: string | null;
    step_up_required?: boolean;
    app_id?: string | null;
    is_default?: boolean;
  },
) {
  const payload: Record<string, unknown> = {};
  if (body.name !== undefined) payload.name = body.name;
  if (body.allowed_models !== undefined) payload.allowed_models = body.allowed_models;
  if (body.daily_spend_cap !== undefined) payload.daily_spend_cap = body.daily_spend_cap;
  if (body.prices !== undefined) payload.prices = body.prices;
  if (body.auth_group !== undefined) payload.auth_group = body.auth_group;
  if (body.step_up_required !== undefined) payload.step_up_required = body.step_up_required;
  if (body.app_id !== undefined) payload.app_id = body.app_id;
  if (body.is_default === true) payload.is_default = true;
  if (typeof body.provider_key === "string" && body.provider_key.trim()) {
    payload.provider_key = body.provider_key.trim();
  }
  return apiRequest(`${AI_GATEWAYS_PATH}/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function listGatewayAllowlist(): Promise<string[]> {
  const body = await apiRequest<{ hosts?: unknown[] }>(AI_GATEWAY_ALLOWLIST_PATH);
  return (body?.hosts ?? []).filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

export async function addGatewayAllowlistHost(host: string) {
  return apiRequest<{ host: string }>(AI_GATEWAY_ALLOWLIST_PATH, {
    method: "POST",
    body: JSON.stringify({ host }),
  });
}

export async function removeGatewayAllowlistHost(host: string) {
  const response = await apiFetch(`${AI_GATEWAY_ALLOWLIST_PATH}?host=${encodeURIComponent(host)}`, {
    method: "DELETE",
  });
  if (!response.ok && response.status !== 204) {
    const payload = await response.json().catch(() => null);
    const record = payload && typeof payload === "object" ? (payload as { error?: string; code?: string }) : {};
    throw new ApiRequestError(record.error || "Request failed", response.status, record.code || "", payload);
  }
}

export async function deleteGateway(id: string) {
  const response = await apiFetch(`${AI_GATEWAYS_PATH}/${id}`, { method: "DELETE" });
  if (!response.ok && response.status !== 204) {
    const payload = await response.json().catch(() => null);
    const record = payload && typeof payload === "object" ? (payload as { error?: string; code?: string }) : {};
    throw new ApiRequestError(record.error || "Request failed", response.status, record.code || "", payload);
  }
}

export type AgentContextProject = { id: string; name: string };

export async function getAgentContext(): Promise<{ can_manage: boolean; projects: AgentContextProject[] }> {
  const body = await apiRequest<{ can_manage?: boolean; projects?: unknown[] }>(BYOK_CONTEXT_PATH);
  const projects = (body?.projects ?? []).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || typeof row.name !== "string") return [];
    return [{ id: row.id, name: row.name }];
  });
  return { can_manage: body?.can_manage === true, projects };
}

export type AiUsageTotals = {
  requests: number;
  input_tokens: number;
  output_tokens: number;
  estimated_cost: string;
  allowed: number;
  denied: number;
};

export type AiUsageGroup = {
  key: string;
  label: string;
  requests: number;
  input_tokens: number;
  output_tokens: number;
  estimated_cost: string;
  allowed: number;
  denied: number;
};

export type AiUsageReport = {
  totals: AiUsageTotals;
  group_by: string;
  groups: AiUsageGroup[];
};

export type AiUsageRecord = {
  id: string;
  gateway_id: string | null;
  identity_type: string;
  identity_label: string | null;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  status: string;
  decision_reason: string | null;
  estimated_cost: string;
  created_at: string | null;
};

function asCount(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

const EMPTY_USAGE_TOTALS: AiUsageTotals = {
  requests: 0,
  input_tokens: 0,
  output_tokens: 0,
  estimated_cost: "0.000000",
  allowed: 0,
  denied: 0,
};

function usageTotalsFromApi(value: unknown): AiUsageTotals {
  if (!value || typeof value !== "object" || Array.isArray(value)) return EMPTY_USAGE_TOTALS;
  const row = value as Record<string, unknown>;
  return {
    requests: asCount(row.requests),
    input_tokens: asCount(row.input_tokens),
    output_tokens: asCount(row.output_tokens),
    estimated_cost: typeof row.estimated_cost === "string" ? row.estimated_cost : String(row.estimated_cost ?? "0.000000"),
    allowed: asCount(row.allowed),
    denied: asCount(row.denied),
  };
}

function usageGroupFromApi(value: unknown): AiUsageGroup | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.key !== "string") return null;
  return {
    key: row.key,
    label: typeof row.label === "string" ? row.label : row.key,
    requests: asCount(row.requests),
    input_tokens: asCount(row.input_tokens),
    output_tokens: asCount(row.output_tokens),
    estimated_cost: typeof row.estimated_cost === "string" ? row.estimated_cost : String(row.estimated_cost ?? "0.000000"),
    allowed: asCount(row.allowed),
    denied: asCount(row.denied),
  };
}

/** Usage metadata only. Key material is dropped even if a payload includes it. */
export function usageReportFromApi(value: unknown): AiUsageReport {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { totals: EMPTY_USAGE_TOTALS, group_by: "model", groups: [] };
  }
  const row = value as Record<string, unknown>;
  return {
    totals: usageTotalsFromApi(row.totals),
    group_by: typeof row.group_by === "string" ? row.group_by : "model",
    groups: Array.isArray(row.groups)
      ? row.groups.flatMap((item) => {
          const group = usageGroupFromApi(item);
          return group ? [group] : [];
        })
      : [],
  };
}

/** Public usage fields only. Tokens and provider keys are dropped. */
export function usageRecordFromApi(value: unknown): AiUsageRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string") return null;
  return {
    id: row.id,
    gateway_id: typeof row.gateway_id === "string" ? row.gateway_id : null,
    identity_type: typeof row.identity_type === "string" ? row.identity_type : "",
    identity_label: typeof row.identity_label === "string" ? row.identity_label : null,
    provider: typeof row.provider === "string" ? row.provider : "",
    model: typeof row.model === "string" ? row.model : "",
    input_tokens: asCount(row.input_tokens),
    output_tokens: asCount(row.output_tokens),
    status: typeof row.status === "string" ? row.status : "",
    decision_reason: typeof row.decision_reason === "string" && row.decision_reason.trim()
      ? row.decision_reason
      : null,
    estimated_cost: typeof row.estimated_cost === "string" ? row.estimated_cost : String(row.estimated_cost ?? "0.000000"),
    created_at: typeof row.created_at === "string" ? row.created_at : null,
  };
}

export async function getAiUsage(groupBy?: string): Promise<AiUsageReport> {
  const query = groupBy ? `?group_by=${encodeURIComponent(groupBy)}` : "";
  const body = await apiRequest<unknown>(`${AI_USAGE_PATH}${query}`);
  return usageReportFromApi(body);
}

export async function listAiUsageRecords(): Promise<AiUsageRecord[]> {
  const body = await apiRequest<{ records?: unknown[] }>(AI_USAGE_RECORDS_PATH);
  return (body?.records ?? []).flatMap((item) => {
    const record = usageRecordFromApi(item);
    return record ? [record] : [];
  });
}

export type AiPolicySourceScope = "all" | "roles" | "agents";
export type AiPiiRedactionMode = "redact" | "block";

export type AiGatewayPolicy = {
  id: string;
  org_id: string;
  gateway_id: string;
  name: string;
  description: string | null;
  enabled: boolean;
  source_scope: AiPolicySourceScope;
  source_ids: string[];
  allowed_models: string[];
  group_budget_limit: string | null;
  individual_budget_limit: string | null;
  budget_reset_days: number;
  group_token_limit: number | null;
  individual_token_limit: number | null;
  token_reset_days: number;
  pii_redaction_enabled: boolean;
  pii_redaction_mode: AiPiiRedactionMode;
  prompt_capture_enabled: boolean;
  prompt_capture_retention_days: number;
  created_at: string | null;
  updated_at: string | null;
};

export type AiPolicyWriteBody = {
  gateway_id?: string;
  name?: string;
  description?: string | null;
  enabled?: boolean;
  source_scope?: AiPolicySourceScope;
  source_ids?: string[];
  allowed_models?: string[];
  group_budget_limit?: number | null;
  individual_budget_limit?: number | null;
  budget_reset_days?: number;
  group_token_limit?: number | null;
  individual_token_limit?: number | null;
  token_reset_days?: number;
  pii_redaction_enabled?: boolean;
  pii_redaction_mode?: AiPiiRedactionMode;
  prompt_capture_enabled?: boolean;
  prompt_capture_retention_days?: number;
};

export type AiPromptCapture = {
  id: string;
  policy_id: string | null;
  gateway_id: string | null;
  identity_id: string | null;
  model: string;
  prompt_text: string;
  response_summary: string | null;
  created_at: string | null;
  expires_at: string | null;
};

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function asNullableLimit(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function asResetDays(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : fallback;
}

/** Public policy fields only. Key material is dropped even if a payload includes it. */
export function policyFromApi(value: unknown): AiGatewayPolicy | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.gateway_id !== "string" || typeof row.name !== "string") {
    return null;
  }
  const scope = row.source_scope;
  const sourceScope: AiPolicySourceScope = scope === "roles" || scope === "agents" ? scope : "all";
  const mode = row.pii_redaction_mode === "block" ? "block" : "redact";
  return {
    id: row.id,
    org_id: typeof row.org_id === "string" ? row.org_id : "",
    gateway_id: row.gateway_id,
    name: row.name,
    description: typeof row.description === "string" ? row.description : null,
    enabled: row.enabled === true,
    source_scope: sourceScope,
    source_ids: asStringList(row.source_ids),
    allowed_models: asStringList(row.allowed_models),
    group_budget_limit: row.group_budget_limit == null ? null : String(row.group_budget_limit),
    individual_budget_limit: row.individual_budget_limit == null ? null : String(row.individual_budget_limit),
    budget_reset_days: asResetDays(row.budget_reset_days, 30),
    group_token_limit: asNullableLimit(row.group_token_limit),
    individual_token_limit: asNullableLimit(row.individual_token_limit),
    token_reset_days: asResetDays(row.token_reset_days, 1),
    pii_redaction_enabled: row.pii_redaction_enabled === true,
    pii_redaction_mode: mode,
    prompt_capture_enabled: row.prompt_capture_enabled === true,
    prompt_capture_retention_days: asResetDays(row.prompt_capture_retention_days, 30),
    created_at: typeof row.created_at === "string" ? row.created_at : null,
    updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
  };
}

export async function listPolicies(gatewayId?: string): Promise<AiGatewayPolicy[]> {
  const query = gatewayId ? `?gateway_id=${encodeURIComponent(gatewayId)}` : "";
  const body = await apiRequest<{ policies?: unknown[] }>(`${AI_POLICIES_PATH}${query}`);
  return (body?.policies ?? []).flatMap((item) => {
    const policy = policyFromApi(item);
    return policy ? [policy] : [];
  });
}

export async function createPolicy(body: AiPolicyWriteBody & { gateway_id: string; name: string }) {
  return apiRequest<{ policy?: unknown }>(AI_POLICIES_PATH, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function updatePolicy(id: string, body: AiPolicyWriteBody) {
  return apiRequest<{ policy?: unknown }>(`${AI_POLICIES_PATH}/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function deletePolicy(id: string) {
  const response = await apiFetch(`${AI_POLICIES_PATH}/${id}`, { method: "DELETE" });
  if (!response.ok && response.status !== 204) {
    const payload = await response.json().catch(() => null);
    const record = payload && typeof payload === "object" ? (payload as { error?: string; code?: string }) : {};
    throw new ApiRequestError(record.error || "Request failed", response.status, record.code || "", payload);
  }
}

function captureFromApi(value: unknown): AiPromptCapture | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string") return null;
  return {
    id: row.id,
    policy_id: typeof row.policy_id === "string" ? row.policy_id : null,
    gateway_id: typeof row.gateway_id === "string" ? row.gateway_id : null,
    identity_id: typeof row.identity_id === "string" ? row.identity_id : null,
    model: typeof row.model === "string" ? row.model : "",
    prompt_text: typeof row.prompt_text === "string" ? row.prompt_text : "",
    response_summary: typeof row.response_summary === "string" ? row.response_summary : null,
    created_at: typeof row.created_at === "string" ? row.created_at : null,
    expires_at: typeof row.expires_at === "string" ? row.expires_at : null,
  };
}

export async function listPolicyCaptures(policyId: string): Promise<AiPromptCapture[]> {
  const body = await apiRequest<{ captures?: unknown[] }>(`${AI_POLICIES_PATH}/${policyId}/captures`);
  return (body?.captures ?? []).flatMap((item) => {
    const capture = captureFromApi(item);
    return capture ? [capture] : [];
  });
}

export async function probeByokAgent(gatewayId?: string): Promise<AgentWorkspaceModel> {
  try {
    const body = await apiRequest<ByokProbeBody>(BYOK_PROBE_PATH, {
      method: "POST",
      body: JSON.stringify(gatewayId ? { gateway_id: gatewayId } : {}),
    });
    return clearConnectKey(modelFromProbe(200, body));
  } catch (error) {
    if (error instanceof ApiRequestError) {
      const body = error.body && typeof error.body === "object" ? (error.body as ByokProbeBody) : null;
      return clearConnectKey(modelFromProbe(error.status, body));
    }
    return clearConnectKey({ ...modelFromProbe(502, { code: "probe_failed" }) });
  }
}

export type ListedByokConversation = {
  id: string;
  gateway_id: string | null;
  title: string;
  project_id: string | null;
  updated_at: string | null;
};

function conversationFromApi(value: unknown): ListedByokConversation | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string") return null;
  const title = typeof row.title === "string" && row.title.trim() ? row.title.trim() : "New conversation";
  return {
    id: row.id,
    gateway_id: typeof row.gateway_id === "string" ? row.gateway_id : null,
    title,
    project_id: typeof row.project_id === "string" ? row.project_id : null,
    updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
  };
}

export async function listConversations(): Promise<ListedByokConversation[]> {
  const body = await apiRequest<{ conversations?: unknown[] }>(BYOK_CONVERSATIONS_PATH);
  return (body?.conversations ?? []).flatMap((item) => {
    const conversation = conversationFromApi(item);
    return conversation ? [conversation] : [];
  });
}

export function threadCardsOf(conversations: ListedByokConversation[]): AgentThreadCard[] {
  return conversations.map((conversation) => ({
    id: conversation.id,
    title: conversation.title,
    gateway_id: conversation.gateway_id,
  }));
}

/** First conversation whose gateway is the one on screen. The list is newest first. */
export function conversationIdForGateway(
  conversations: Array<{ id: string; gateway_id?: string | null }>,
  selectedGatewayId: string,
): string | null {
  return conversations.find((conversation) => conversation.gateway_id === selectedGatewayId)?.id ?? null;
}

/** Skip detached transcripts (null gateway_id) when opening the workspace. */
export function pickOpenConversationId(
  conversations: Array<{ id: string; gateway_id?: string | null }>,
  selectedGatewayId?: string | null,
): string | null {
  if (selectedGatewayId) return conversationIdForGateway(conversations, selectedGatewayId);
  return conversations.find((conversation) => typeof conversation.gateway_id === "string")?.id ?? null;
}

/** Include detached transcripts after the last gateway is removed. */
export function pickRetainedConversationId(
  conversations: Array<{ id: string; gateway_id?: string | null }>,
  selectedGatewayId?: string | null,
): string | null {
  if (selectedGatewayId) {
    return conversationIdForGateway(conversations, selectedGatewayId) ?? conversations[0]?.id ?? null;
  }
  return conversations[0]?.id ?? null;
}

export async function createConversation(input: { gateway_id: string; title?: string }) {
  return apiRequest<{
    conversation: { id: string; title?: string; gateway_id?: string | null; project_id?: string | null };
  }>(BYOK_CONVERSATIONS_PATH, {
    method: "POST",
    body: JSON.stringify({
      gateway_id: input.gateway_id,
      title: input.title ?? "New conversation",
    }),
  });
}

export async function pinConversationProject(conversationId: string, projectId: string) {
  return apiRequest<{ conversation: { id: string; project_id: string | null } }>(
    `${BYOK_CONVERSATIONS_PATH}/${conversationId}`,
    {
      method: "PATCH",
      body: JSON.stringify({ project_id: projectId }),
    },
  );
}

export type ByokMessageDto = {
  id: string;
  role: string;
  body: string;
  status: string;
  tool_call?: unknown;
};

export async function getConversation(id: string) {
  return apiRequest<{
    conversation?: {
      id?: string;
      project_id?: string | null;
      gateway_id?: string | null;
      title?: string;
    };
    messages?: ByokMessageDto[];
  }>(`${BYOK_CONVERSATIONS_PATH}/${id}`);
}

export function messagesFromApi(messages: ByokMessageDto[] | undefined): AgentMessage[] {
  return (messages ?? []).map(messageFromApi);
}

function messageFromApi(message: ByokMessageDto): AgentMessage {
  const toolCalls = toolCardsFromApi(message.tool_call);
  return {
    id: message.id,
    role: message.role === "assistant" ? "assistant" : "user",
    content: message.body,
    status: message.status === "incomplete" ? "incomplete" : "complete",
    toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
  };
}

function eventFromFrame(event: string, data: string): AgentStreamEvent | null {
  let parsed: Record<string, unknown> = {};
  try {
    const value: unknown = JSON.parse(data);
    if (value && typeof value === "object") parsed = value as Record<string, unknown>;
  } catch {
    return event === "error" ? { type: "error" } : null;
  }
  if (event === "token" && typeof parsed.text === "string") return { type: "token", text: parsed.text };
  if (event === "done") {
    const message = parsed.message;
    const row = message && typeof message === "object" ? (message as Record<string, unknown>) : {};
    const tools = toolCardsFromApi(row.tool_call);
    return {
      type: "done",
      id: typeof row.id === "string" ? row.id : "assistant",
      body: typeof row.body === "string" ? row.body : "",
      status: row.status === "incomplete" ? "incomplete" : "complete",
      tools: tools.length > 0 ? tools : undefined,
    };
  }
  if (event === "tool") {
    const tools = toolCardsFromApi(parsed.tool ?? parsed);
    const tool = tools[0];
    return tool ? { type: "tool", tool } : null;
  }
  if (event === "invalid_key") return { type: "invalid_key" };
  if (event === "rate_limited") return { type: "rate_limited" };
  if (event === "error") return { type: "error" };
  return null;
}

const STREAM_ENDED = "The reply stream ended before it finished.";

function isTerminalStreamEvent(event: AgentStreamEvent): boolean {
  return event.type === "done" || event.type === "invalid_key" || event.type === "rate_limited" || event.type === "error";
}

/**
 * JSON refusal from POST .../messages, before any SSE bytes.
 * The server has not stored the user turn. `null` means this is not that refusal
 * (a stream failure still belongs to failStream).
 */
export function agentPostDenial(error: unknown): { message: string; authorizeUrl: string | null } | null {
  if (!(error instanceof ApiRequestError)) return null;
  const body = error.body && typeof error.body === "object" ? (error.body as Record<string, unknown>) : null;
  const fromBody = body && typeof body.error === "string" ? body.error.trim() : "";
  const message = (fromBody || error.message.trim() || "The request was denied.").slice(0, 500);
  const authorizeUrl = body && typeof body.authorize_url === "string" ? body.authorize_url : null;
  return { message, authorizeUrl };
}

/** Read agent SSE frames. EOF or a missing body without a terminal event is a failure. */
export async function readAgentSse(
  body: ReadableStream<Uint8Array> | null,
  onEvent: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
) {
  if (signal?.aborted) {
    const aborted = new Error("The operation was aborted.");
    aborted.name = "AbortError";
    throw aborted;
  }
  if (!body) throw new Error(STREAM_ENDED);
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let sawTerminal = false;
  const stop = () => {
    void reader.cancel().catch(() => undefined);
  };
  if (signal) {
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  }
  try {
    for (;;) {
      let next: Awaited<ReturnType<typeof reader.read>>;
      try {
        next = await reader.read();
      } catch (error) {
        if (sawTerminal) return;
        throw error;
      }
      if (next.done) {
        buffer += decoder.decode();
      } else {
        buffer += decoder.decode(next.value, { stream: true });
      }
      buffer = buffer.replace(/\r\n/g, "\n");
      let mark = buffer.indexOf("\n\n");
      while (mark !== -1) {
        const raw = buffer.slice(0, mark);
        buffer = buffer.slice(mark + 2);
        let event = "message";
        const data: string[] = [];
        for (const line of raw.split("\n")) {
          if (line.startsWith("event:")) event = line.slice("event:".length).trim();
          if (line.startsWith("data:")) data.push(line.slice("data:".length).trim());
        }
        const parsed = eventFromFrame(event, data.join("\n"));
        if (parsed) {
          onEvent(parsed);
          if (isTerminalStreamEvent(parsed)) sawTerminal = true;
        }
        mark = buffer.indexOf("\n\n");
      }
      if (next.done) {
        if (!sawTerminal) throw new Error(STREAM_ENDED);
        return;
      }
    }
  } finally {
    signal?.removeEventListener("abort", stop);
    try {
      reader.releaseLock();
    } catch {
      // cancel() may already have released the reader.
    }
  }
}

export async function deleteConversation(id: string) {
  const response = await apiFetch(`${BYOK_CONVERSATIONS_PATH}/${id}`, { method: "DELETE" });
  if (!response.ok && response.status !== 204) {
    const payload = await response.json().catch(() => null);
    const record = payload && typeof payload === "object" ? (payload as { error?: string; code?: string }) : {};
    throw new ApiRequestError(record.error || "Request failed", response.status, record.code || "", payload);
  }
}

export async function streamConversationMessage(
  conversationId: string,
  body: string,
  onEvent: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
  model?: string | null,
) {
  const payload: Record<string, unknown> = { body };
  if (typeof model === "string" && model.trim()) payload.model = model.trim();
  const response = await apiFetch(`${BYOK_CONVERSATIONS_PATH}/${conversationId}/messages`, {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const record = payload && typeof payload === "object" ? (payload as { error?: string; code?: string }) : {};
    throw new ApiRequestError(record.error || "Request failed", response.status, record.code || "", payload);
  }
  await readAgentSse(response.body, onEvent, signal);
}

function loadedThreadGatewayId(detail: {
  conversation?: { gateway_id?: string | null };
}): string | null | undefined {
  if (!detail.conversation) return undefined;
  if (typeof detail.conversation.gateway_id === "string") return detail.conversation.gateway_id;
  if (detail.conversation.gateway_id === null) return null;
  return undefined;
}

function conversationsWithBinding(
  conversations: AgentThreadCard[],
  conversationId: string,
  gatewayId: string | null | undefined,
): AgentThreadCard[] {
  if (gatewayId === undefined) return conversations;
  return conversations.map((thread) => (
    thread.id === conversationId ? { ...thread, gateway_id: gatewayId } : thread
  ));
}

export async function loadWorkspace(gatewayId?: string): Promise<AgentWorkspaceModel> {
  const probed = await probeByokAgent(gatewayId);
  if (probed.state === "permission") return clearConnectKey({ ...probed, conversations: [] });
  let existing: ListedByokConversation[];
  try {
    existing = await listConversations();
  } catch {
    if (!probed.probeOk) return clearConnectKey({ ...probed, conversations: [] });
    return clearConnectKey({ ...probed, conversations: [], contextState: "error-with-retry" });
  }
  const conversations = threadCardsOf(existing);
  const selectedGatewayId = gatewayId ?? probed.selectedGatewayId;
  const conversationId = probed.probeOk
    ? pickOpenConversationId(existing, selectedGatewayId)
    : pickRetainedConversationId(existing, selectedGatewayId);
  if (!conversationId) {
    return clearConnectKey({
      ...probed,
      conversations,
      conversationId: null,
      messages: [],
      pinnedProjectId: null,
    });
  }
  try {
    const detail = await getConversation(conversationId);
    const binding = loadedThreadGatewayId(detail);
    return clearConnectKey({
      ...probed,
      conversations: conversationsWithBinding(conversations, conversationId, binding),
      conversationId,
      messages: messagesFromApi(detail.messages),
      pinnedProjectId: detail.conversation?.project_id ?? null,
      selectedGatewayId:
        probed.selectedGatewayId
        ?? (typeof detail.conversation?.gateway_id === "string" ? detail.conversation.gateway_id : null),
    });
  } catch {
    return clearConnectKey({
      ...probed,
      conversations,
      conversationId,
      messages: [],
      state: probed.probeOk ? "error-with-retry" : probed.state,
      contextState: "error-with-retry",
    });
  }
}
