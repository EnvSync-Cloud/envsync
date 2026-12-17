import { ApiRequestError, apiFetch, apiRequest } from "@/api/base";
import {
  clearConnectKey,
  modelFromProbe,
  type AgentMessage,
  type AgentStreamEvent,
  type AgentWorkspaceModel,
  type ByokProbeBody,
} from "@/pages/Agent/agent-model";

export const AI_GATEWAYS_PATH = "/api/ai/gateways";
export const BYOK_PROBE_PATH = "/api/ai/agent/probe";
export const BYOK_CONVERSATIONS_PATH = "/api/ai/agent/conversations";

export type ConnectGatewayBody = {
  name: string;
  provider: string;
  allowed_models: string[];
  provider_key: string;
  daily_spend_cap: string;
  prices: Array<{ model: string; input_per_million: number; output_per_million: number }>;
};

/** Body for the existing gateway create route. The sheet must not keep this key. */
export function connectGatewayBody(input: {
  name: string;
  provider: string;
  model: string;
  daily_spend_cap: string;
  provider_key: string;
}): ConnectGatewayBody {
  return {
    name: input.name,
    provider: input.provider,
    allowed_models: [input.model],
    provider_key: input.provider_key,
    daily_spend_cap: input.daily_spend_cap,
    prices: [{ model: input.model, input_per_million: 0, output_per_million: 0 }],
  };
}

export async function connectGateway(body: ConnectGatewayBody) {
  return apiRequest(AI_GATEWAYS_PATH, {
    method: "POST",
    body: JSON.stringify(body),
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

export async function listConversations(): Promise<Array<{ id: string }>> {
  const body = await apiRequest<{ conversations?: Array<{ id: string }> }>(BYOK_CONVERSATIONS_PATH);
  return body?.conversations ?? [];
}

export async function createConversation(input: { gateway_id: string; title?: string }) {
  return apiRequest<{ conversation: { id: string } }>(BYOK_CONVERSATIONS_PATH, {
    method: "POST",
    body: JSON.stringify({
      gateway_id: input.gateway_id,
      title: input.title ?? "New conversation",
    }),
  });
}

export type ByokMessageDto = {
  id: string;
  role: string;
  body: string;
  status: string;
};

export async function getConversation(id: string) {
  return apiRequest<{ messages?: ByokMessageDto[] }>(`${BYOK_CONVERSATIONS_PATH}/${id}`);
}

function messageFromApi(message: ByokMessageDto): AgentMessage {
  return {
    id: message.id,
    role: message.role === "assistant" ? "assistant" : "user",
    content: message.body,
    status: message.status === "incomplete" ? "incomplete" : "complete",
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
    return {
      type: "done",
      id: typeof row.id === "string" ? row.id : "assistant",
      body: typeof row.body === "string" ? row.body : "",
      status: row.status === "incomplete" ? "incomplete" : "complete",
    };
  }
  if (event === "invalid_key") return { type: "invalid_key" };
  if (event === "rate_limited") return { type: "rate_limited" };
  if (event === "error") return { type: "error" };
  return null;
}

async function readSse(response: Response, onEvent: (event: AgentStreamEvent) => void) {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const next = await reader.read();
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
        if (parsed) onEvent(parsed);
        mark = buffer.indexOf("\n\n");
      }
      if (next.done) break;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function streamConversationMessage(
  conversationId: string,
  body: string,
  onEvent: (event: AgentStreamEvent) => void,
) {
  const response = await apiFetch(`${BYOK_CONVERSATIONS_PATH}/${conversationId}/messages`, {
    method: "POST",
    body: JSON.stringify({ body }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const record = payload && typeof payload === "object" ? (payload as { error?: string; code?: string }) : {};
    throw new ApiRequestError(record.error || "Request failed", response.status, record.code || "", payload);
  }
  await readSse(response, onEvent);
}

export async function loadWorkspace(gatewayId?: string): Promise<AgentWorkspaceModel> {
  const probed = await probeByokAgent(gatewayId);
  if (!probed.probeOk || !probed.selectedGatewayId) return probed;
  try {
    const existing = await listConversations();
    let conversationId = existing[0]?.id ?? null;
    if (!conversationId) {
      const created = await createConversation({ gateway_id: probed.selectedGatewayId });
      conversationId = created.conversation.id;
    }
    const detail = await getConversation(conversationId);
    const messages = (detail.messages ?? []).map(messageFromApi);
    return clearConnectKey({ ...probed, conversationId, messages });
  } catch {
    return probed;
  }
}
