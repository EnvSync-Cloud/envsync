export type AgentWorkspaceState =
  | "loading"
  | "empty"
  | "no-key"
  | "invalid-key"
  | "rate-limited"
  | "error-with-retry"
  | "permission";

export type AgentGatewayCard = {
  id: string;
  name: string;
  key_hint: string | null;
  model: string | null;
};

export type AgentProjectCard = {
  id: string;
  name: string;
};

export type AgentMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
};

export type AgentWorkspaceModel = {
  state: AgentWorkspaceState;
  canManage: boolean;
  gateways: AgentGatewayCard[];
  projects: AgentProjectCard[];
  messages: AgentMessage[];
  keyDraft: string;
  connectName: string;
  connectProvider: string;
  connectModel: string;
  connectSpend: string;
  selectedGatewayId: string | null;
  modelName: string | null;
  probeOk: boolean;
  awaitingChoice: boolean;
};

export type ByokProbeBody = {
  code?: string;
  ok?: boolean;
  can_manage?: boolean;
  error?: string;
  gateway?: unknown;
  gateways?: unknown;
  projects?: unknown;
};

export function initialAgentModel(): AgentWorkspaceModel {
  return {
    state: "loading",
    canManage: false,
    gateways: [],
    projects: [],
    messages: [],
    keyDraft: "",
    connectName: "Workspace model",
    connectProvider: "openai",
    connectModel: "gpt-4o-mini",
    connectSpend: "25",
    selectedGatewayId: null,
    modelName: null,
    probeOk: false,
    awaitingChoice: false,
  };
}

/** Clears the connect sheet. The provider key is not retained on the model. */
export function clearConnectKey(model: AgentWorkspaceModel): AgentWorkspaceModel {
  return { ...model, keyDraft: "" };
}

export function composerEnabled(model: AgentWorkspaceModel): boolean {
  return model.state === "empty" && model.probeOk && !model.awaitingChoice;
}

function cardOf(value: unknown): AgentGatewayCard | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.name !== "string") return null;
  return {
    id: row.id,
    name: row.name,
    key_hint: typeof row.key_hint === "string" ? row.key_hint : null,
    model: typeof row.model === "string" ? row.model : null,
  };
}

function cardsOf(value: unknown): AgentGatewayCard[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const card = cardOf(item);
    return card ? [card] : [];
  });
}

function projectsOf(value: unknown): AgentProjectCard[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || typeof row.name !== "string") return [];
    return [{ id: row.id, name: row.name }];
  });
}

export function modelFromProbe(status: number, body: ByokProbeBody | null): AgentWorkspaceModel {
  const code = typeof body?.code === "string" ? body.code : "";
  const gateways = cardsOf(body?.gateways);
  const gateway = cardOf(body?.gateway);
  const listed = gateway && !gateways.some((item) => item.id === gateway.id)
    ? [gateway, ...gateways]
    : gateways;
  const base: AgentWorkspaceModel = {
    ...initialAgentModel(),
    canManage: body?.can_manage === true,
    gateways: listed,
    projects: projectsOf(body?.projects),
    selectedGatewayId: gateway?.id ?? null,
    modelName: gateway?.model ?? null,
  };

  if (status === 403 || code === "ai_agent_forbidden") {
    return { ...base, state: "permission", canManage: false, probeOk: false, awaitingChoice: false };
  }
  if (status === 409 || code === "no_key") {
    return { ...base, state: "no-key", probeOk: false, awaitingChoice: false };
  }
  if (status === 422 || code === "invalid_key") {
    return { ...base, state: "invalid-key", probeOk: false };
  }
  if (status === 429 || code === "rate_limited") {
    return { ...base, state: "rate-limited", probeOk: false };
  }
  if (code === "select_gateway") {
    return { ...base, state: "empty", probeOk: false, awaitingChoice: true };
  }
  if (status >= 200 && status < 300 && code === "ok") {
    const only = listed.length === 1 ? listed[0] : undefined;
    return {
      ...base,
      state: "empty",
      probeOk: true,
      awaitingChoice: false,
      selectedGatewayId: gateway?.id ?? only?.id ?? null,
      modelName: gateway?.model ?? only?.model ?? null,
    };
  }
  return { ...base, state: "error-with-retry", probeOk: false, awaitingChoice: false };
}

export function workspaceStatusCopy(model: AgentWorkspaceModel): string {
  switch (model.state) {
    case "loading":
      return "Checking the connected model.";
    case "no-key":
      return "No provider key is connected.";
    case "invalid-key":
      return "The provider key was rejected.";
    case "rate-limited":
      return "The provider is rate limiting requests.";
    case "error-with-retry":
      return "The workspace could not be loaded.";
    case "permission":
      return "You do not have permission to use the AI gateway.";
    case "empty":
      return model.awaitingChoice ? "Choose a model to start." : "No messages yet.";
    default:
      return "No messages yet.";
  }
}
