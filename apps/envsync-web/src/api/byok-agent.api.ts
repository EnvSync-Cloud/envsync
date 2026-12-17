import { ApiRequestError, apiRequest } from "@/api/base";
import {
  clearConnectKey,
  modelFromProbe,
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
  return apiRequest(BYOK_CONVERSATIONS_PATH, {
    method: "POST",
    body: JSON.stringify({
      gateway_id: input.gateway_id,
      title: input.title ?? "New conversation",
    }),
  });
}

export async function loadWorkspace(gatewayId?: string): Promise<AgentWorkspaceModel> {
  const probed = await probeByokAgent(gatewayId);
  if (!probed.probeOk || !probed.selectedGatewayId) return probed;
  try {
    const existing = await listConversations();
    if (existing.length === 0) {
      await createConversation({ gateway_id: probed.selectedGatewayId });
    }
  } catch {
    return probed;
  }
  return probed;
}
