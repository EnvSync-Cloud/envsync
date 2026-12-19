import { ApiRequestError, apiFetch, apiRequest } from "@/api/base";
import {
  clearConnectKey,
  modelFromProbe,
  toolCardsFromApi,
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

export type ListedByokConversation = {
  id: string;
  gateway_id: string | null;
};

export async function listConversations(): Promise<ListedByokConversation[]> {
  const body = await apiRequest<{ conversations?: ListedByokConversation[] }>(BYOK_CONVERSATIONS_PATH);
  return body?.conversations ?? [];
}

/** First conversation whose gateway is the one on screen. The list is newest first. */
export function conversationIdForGateway(
  conversations: Array<{ id: string; gateway_id?: string | null }>,
  selectedGatewayId: string,
): string | null {
  return conversations.find((conversation) => conversation.gateway_id === selectedGatewayId)?.id ?? null;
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
    conversation?: { project_id?: string | null };
    messages?: ByokMessageDto[];
  }>(`${BYOK_CONVERSATIONS_PATH}/${id}`);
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

export async function streamConversationMessage(
  conversationId: string,
  body: string,
  onEvent: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
) {
  const response = await apiFetch(`${BYOK_CONVERSATIONS_PATH}/${conversationId}/messages`, {
    method: "POST",
    body: JSON.stringify({ body }),
    signal,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const record = payload && typeof payload === "object" ? (payload as { error?: string; code?: string }) : {};
    throw new ApiRequestError(record.error || "Request failed", response.status, record.code || "", payload);
  }
  await readAgentSse(response.body, onEvent, signal);
}

export async function loadWorkspace(gatewayId?: string): Promise<AgentWorkspaceModel> {
  const probed = await probeByokAgent(gatewayId);
  if (!probed.probeOk || !probed.selectedGatewayId) return probed;
  try {
    const existing = await listConversations();
    let conversationId = conversationIdForGateway(existing, probed.selectedGatewayId);
    if (!conversationId) {
      const created = await createConversation({ gateway_id: probed.selectedGatewayId });
      conversationId = created.conversation.id;
    }
    const detail = await getConversation(conversationId);
    const messages = (detail.messages ?? []).map(messageFromApi);
    return clearConnectKey({
      ...probed,
      conversationId,
      messages,
      pinnedProjectId: detail.conversation?.project_id ?? null,
    });
  } catch {
    return clearConnectKey({ ...probed, contextState: "error-with-retry" });
  }
}
