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
  allowed_models: string[];
};

export type AgentProjectCard = {
  id: string;
  name: string;
};

export type AgentThreadCard = {
  id: string;
  title: string;
  gateway_id: string | null;
};

export type AgentContextState = "loading" | "empty" | "error-with-retry" | "pinned" | "list";

export type AgentToolProject = {
  id: string;
  name: string;
  environments: string[];
};

export type AgentToolCard = {
  id: string;
  name: string;
  status: "running" | "complete" | "error";
  code: string | null;
  project: AgentToolProject | null;
  projects: AgentToolProject[] | null;
};

export type AgentMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  status?: "complete" | "incomplete";
  toolCalls?: AgentToolCard[];
};

/** Client view of one SSE frame from the agent reply stream. */
export type AgentStreamEvent =
  | { type: "token"; text: string }
  | { type: "tool"; tool: AgentToolCard }
  | { type: "done"; id: string; body: string; status?: "complete" | "incomplete"; tools?: AgentToolCard[] }
  | { type: "invalid_key" }
  | { type: "rate_limited" }
  | { type: "error" };

export type AgentWorkspaceModel = {
  state: AgentWorkspaceState;
  canManage: boolean;
  gateways: AgentGatewayCard[];
  projects: AgentProjectCard[];
  messages: AgentMessage[];
  /** Member threads from GET /api/ai/agent/conversations. Newest first. */
  conversations: AgentThreadCard[];
  /** Null when no reply is in flight. An empty string is an open bubble waiting for tokens. */
  openReply: string | null;
  /** Tool cards for the turn that has not been stored yet. */
  openTools: AgentToolCard[];
  /** Project stored on the conversation. Null when nothing is pinned. */
  pinnedProjectId: string | null;
  /** Set when the context panel should ignore the derived state. */
  contextState: AgentContextState | null;
  conversationId: string | null;
  keyDraft: string;
  connectName: string;
  connectProvider: string;
  connectModel: string;
  connectSpend: string;
  selectedGatewayId: string | null;
  modelName: string | null;
  probeOk: boolean;
  awaitingChoice: boolean;
  /** Server message for a send that was refused before the turn was stored. */
  statusDetail: string | null;
  /** Step-up link from a 403 denial. Only http(s) URLs are kept. */
  authorizeUrl: string | null;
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
    conversations: [],
    openReply: null,
    openTools: [],
    pinnedProjectId: null,
    contextState: null,
    conversationId: null,
    keyDraft: "",
    connectName: "Workspace model",
    connectProvider: "openai",
    connectModel: "gpt-4o-mini",
    connectSpend: "25",
    selectedGatewayId: null,
    modelName: null,
    probeOk: false,
    awaitingChoice: false,
    statusDetail: null,
    authorizeUrl: null,
  };
}

/** Drop javascript: and other non-http(s) targets before they become a link. */
export function safeAuthorizeUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Clears the connect sheet. The provider key is not retained on the model. */
export function clearConnectKey(model: AgentWorkspaceModel): AgentWorkspaceModel {
  return { ...model, keyDraft: "" };
}

export function threadActionsLocked(model: AgentWorkspaceModel): boolean {
  return model.state === "loading" || model.openReply !== null;
}

export function canStartNewThread(model: AgentWorkspaceModel): boolean {
  return model.probeOk && !model.awaitingChoice && Boolean(model.selectedGatewayId) && !threadActionsLocked(model);
}

export function composerEnabled(model: AgentWorkspaceModel): boolean {
  if (model.state !== "empty" || !model.probeOk || model.awaitingChoice || model.openReply !== null) {
    return false;
  }
  if (!model.selectedGatewayId) return false;
  if (!model.conversationId) return true;
  const thread = model.conversations.find((item) => item.id === model.conversationId);
  if (!thread) return true;
  return thread.gateway_id === model.selectedGatewayId;
}

export function prependThreadCard(model: AgentWorkspaceModel, card: AgentThreadCard): AgentWorkspaceModel {
  return {
    ...model,
    conversations: [card, ...model.conversations.filter((thread) => thread.id !== card.id)],
  };
}

export function threadChangesGateway(model: AgentWorkspaceModel, nextGatewayId: string | null | undefined): boolean {
  return typeof nextGatewayId === "string" && nextGatewayId !== model.selectedGatewayId;
}

export function threadLoadRetryId(model: AgentWorkspaceModel): string | null {
  if (model.state !== "error-with-retry" || model.contextState !== "error-with-retry") return null;
  if (!model.conversationId) return null;
  if (!model.conversations.some((thread) => thread.id === model.conversationId)) return null;
  return model.conversationId;
}

export function applyGatewayHealth(
  model: AgentWorkspaceModel,
  probed: AgentWorkspaceModel,
): AgentWorkspaceModel {
  return {
    ...model,
    canManage: probed.canManage,
    gateways: probed.gateways,
    projects: probed.projects,
    probeOk: probed.probeOk,
    awaitingChoice: probed.awaitingChoice,
    state: probed.probeOk ? "loading" : probed.state,
    selectedGatewayId: probed.selectedGatewayId ?? model.selectedGatewayId,
    modelName: probed.modelName,
    statusDetail: null,
    authorizeUrl: null,
  };
}

export function startUserMessage(model: AgentWorkspaceModel, text: string): AgentWorkspaceModel {
  const content = text.trim();
  return {
    ...model,
    state: "empty",
    probeOk: true,
    awaitingChoice: false,
    statusDetail: null,
    authorizeUrl: null,
    openReply: "",
    openTools: [],
    messages: [
      ...model.messages,
      {
        id: `user-${model.messages.length + 1}`,
        role: "user",
        content,
        status: "complete",
      },
    ],
  };
}

export function appendStreamToken(model: AgentWorkspaceModel, token: string): AgentWorkspaceModel {
  return { ...model, openReply: `${model.openReply ?? ""}${token}` };
}

export function finishStream(
  model: AgentWorkspaceModel,
  message: { id: string; body: string; status?: "complete" | "incomplete" },
): AgentWorkspaceModel {
  const toolCalls = model.openTools.filter((card) => card.status !== "running");
  return {
    ...model,
    openReply: null,
    openTools: [],
    statusDetail: null,
    authorizeUrl: null,
    messages: [
      ...model.messages,
      {
        id: message.id,
        role: "assistant",
        content: message.body,
        status: message.status ?? "complete",
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      },
    ],
  };
}

/** A reply failure must not replace a loaded project list with the context-load error. */
function contextStateForReplyFailure(model: AgentWorkspaceModel): AgentContextState {
  if (model.contextState && model.contextState !== "error-with-retry") return model.contextState;
  if (model.pinnedProjectId) return "pinned";
  if (model.projects.length === 0) return "empty";
  return "list";
}

/** Keep every stored turn. Invalid key and rate limit drop an unstored bubble. */
export function failStream(
  model: AgentWorkspaceModel,
  kind: "invalid_key" | "rate_limited" | "error",
): AgentWorkspaceModel {
  if (kind === "invalid_key" || kind === "rate_limited") {
    return {
      ...model,
      state: kind === "invalid_key" ? "invalid-key" : "rate-limited",
      probeOk: false,
      awaitingChoice: false,
      openReply: null,
      openTools: [],
      statusDetail: null,
      authorizeUrl: null,
    };
  }
  const messages = model.openReply
    ? [
        ...model.messages,
        {
          id: `partial-${model.messages.length + 1}`,
          role: "assistant" as const,
          content: model.openReply,
          status: "incomplete" as const,
        },
      ]
    : model.messages;
  return {
    ...model,
    messages,
    openReply: null,
    openTools: [],
    state: "error-with-retry",
    contextState: contextStateForReplyFailure(model),
    probeOk: false,
    awaitingChoice: false,
    statusDetail: null,
    authorizeUrl: null,
  };
}

/**
 * A JSON denial is returned before the user turn is stored.
 * Drop the optimistic turn and show the server message instead of the generic load error.
 */
export function rejectUnstoredTurn(
  model: AgentWorkspaceModel,
  denial: { message: string; authorizeUrl?: string | null },
): AgentWorkspaceModel {
  const dropPendingUser = model.openReply === "" && model.messages.at(-1)?.role === "user";
  const detail = denial.message.trim().slice(0, 500) || "The request was denied.";
  return {
    ...model,
    messages: dropPendingUser ? model.messages.slice(0, -1) : model.messages,
    openReply: null,
    openTools: [],
    statusDetail: detail,
    authorizeUrl: safeAuthorizeUrl(denial.authorizeUrl),
  };
}

/** A stream callback applies only while its send is still the current operation. */
export function streamEventApplies(operationId: number, currentOperationId: number): boolean {
  return operationId === currentOperationId;
}

/** Drop the previous thread immediately so a switch cannot paint the wrong messages. */
export function beginThreadSwitch(
  model: AgentWorkspaceModel,
  conversationId: string,
): AgentWorkspaceModel {
  return {
    ...model,
    state: model.probeOk ? "loading" : model.state,
    conversationId,
    messages: [],
    openReply: null,
    openTools: [],
    statusDetail: null,
    authorizeUrl: null,
    contextState: null,
  };
}

export function applyLoadedThread(
  model: AgentWorkspaceModel,
  input: {
    conversationId: string;
    messages: AgentMessage[];
    pinnedProjectId: string | null;
    gatewayId?: string | null;
  },
): AgentWorkspaceModel {
  const conversations = input.gatewayId === undefined
    ? model.conversations
    : model.conversations.map((thread) => (
      thread.id === input.conversationId ? { ...thread, gateway_id: input.gatewayId ?? null } : thread
    ));
  return {
    ...model,
    state: model.probeOk ? "empty" : model.state,
    conversationId: input.conversationId,
    messages: input.messages,
    pinnedProjectId: input.pinnedProjectId,
    selectedGatewayId: typeof input.gatewayId === "string" ? input.gatewayId : model.selectedGatewayId,
    conversations,
    openReply: null,
    openTools: [],
    contextState: null,
  };
}

/** Clear the open thread while POST /conversations is in flight. */
export function beginNewThread(model: AgentWorkspaceModel): AgentWorkspaceModel {
  return {
    ...model,
    state: model.probeOk ? "loading" : model.state,
    conversationId: null,
    messages: [],
    openReply: null,
    openTools: [],
    statusDetail: null,
    authorizeUrl: null,
    contextState: null,
  };
}

/** Drop the previous gateway's thread so a model change cannot send to the old binding. */
export function beginGatewaySwitch(
  model: AgentWorkspaceModel,
  gatewayId: string,
): AgentWorkspaceModel {
  return {
    ...model,
    state: "loading",
    selectedGatewayId: gatewayId,
    awaitingChoice: false,
    conversationId: null,
    messages: [],
    openReply: null,
    openTools: [],
    statusDetail: null,
    authorizeUrl: null,
    contextState: null,
  };
}

export type PinWriteResult =
  | { ok: true; projectId: string | null; error?: undefined }
  | { ok: false; projectId: string | null; error: unknown };

/**
 * One pin PATCH at a time for the conversation on screen.
 * The next click waits until the earlier request finishes, so the last click
 * is the last write. A load or gateway switch invalidates a result that
 * belongs to the previous screen.
 */
export class ConversationPinQueue {
  private seq = 0;
  private chain: Promise<void> = Promise.resolve();
  private confirmed: string | null = null;
  private conversationId: string | null = null;
  private latest = new Map<string, number>();

  reset(conversationId: string | null, confirmedProjectId: string | null) {
    this.seq += 1;
    this.conversationId = conversationId;
    this.confirmed = confirmedProjectId;
  }

  invalidate() {
    this.seq += 1;
  }

  noteConversation(conversationId: string) {
    if (this.conversationId === conversationId) return;
    this.seq += 1;
    this.conversationId = conversationId;
    this.confirmed = null;
  }

  confirmedProjectId(): string | null {
    return this.confirmed;
  }

  /** Resolves when every pin scheduled so far has finished. */
  settled(): Promise<void> {
    return this.chain;
  }

  pin(
    conversationId: string,
    projectId: string,
    send: (conversationId: string, projectId: string) => Promise<string | null>,
    settle: (result: PinWriteResult) => void,
  ) {
    if (this.conversationId !== null && this.conversationId !== conversationId) return;
    if (this.conversationId === null) this.conversationId = conversationId;
    const attempt = ++this.seq;
    this.latest.set(conversationId, attempt);
    this.chain = this.chain.catch(() => undefined).then(async () => {
      if (this.latest.get(conversationId) !== attempt) return;
      try {
        const saved = await send(conversationId, projectId);
        if (this.latest.get(conversationId) !== attempt) {
          if (this.conversationId === conversationId) this.confirmed = saved;
          return;
        }
        if (this.conversationId !== conversationId) return;
        this.confirmed = saved;
        settle({ ok: true, projectId: saved });
      } catch (error) {
        if (this.latest.get(conversationId) !== attempt || this.conversationId !== conversationId) return;
        settle({ ok: false, projectId: this.confirmed, error });
      }
    });
  }
}

export function applyToolCard(model: AgentWorkspaceModel, card: AgentToolCard): AgentWorkspaceModel {
  const openTools = model.openTools.filter((item) => item.id !== card.id);
  return { ...model, openTools: [...openTools, card] };
}

export function resolveContextState(model: AgentWorkspaceModel): AgentContextState {
  if (model.contextState) return model.contextState;
  if (model.state === "loading") return "loading";
  if (model.state === "error-with-retry") return "error-with-retry";
  if (model.pinnedProjectId) return "pinned";
  if (model.projects.length === 0) return "empty";
  return "list";
}

function projectFromApi(value: unknown): AgentToolProject | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.name !== "string") return null;
  const environments = Array.isArray(row.environments)
    ? row.environments.filter((item): item is string => typeof item === "string")
    : [];
  return { id: row.id, name: row.name, environments };
}

/** Copies the card fields the thread is allowed to show. Secret keys are dropped. */
export function toolCardFromApi(value: unknown): AgentToolCard | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.name !== "string") return null;
  const status = row.status === "running" || row.status === "error" || row.status === "complete"
    ? row.status
    : "complete";
  const projects = Array.isArray(row.projects)
    ? row.projects.flatMap((item) => {
      const project = projectFromApi(item);
      return project ? [project] : [];
    })
    : null;
  return {
    id: row.id,
    name: row.name,
    status,
    code: typeof row.code === "string" ? row.code : null,
    project: projectFromApi(row.project),
    projects: projects && projects.length > 0 ? projects : null,
  };
}

export function toolCardsFromApi(value: unknown): AgentToolCard[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      const card = toolCardFromApi(item);
      return card ? [card] : [];
    });
  }
  const card = toolCardFromApi(value);
  return card ? [card] : [];
}

export function applyAgentStreamEvent(model: AgentWorkspaceModel, event: AgentStreamEvent): AgentWorkspaceModel {
  switch (event.type) {
    case "token":
      return appendStreamToken(model, event.text);
    case "tool":
      return applyToolCard(model, event.tool);
    case "done": {
      const settled = model.openTools.some((card) => card.status !== "running")
        ? model
        : (event.tools ?? []).reduce((next, card) => applyToolCard(next, card), model);
      return finishStream(settled, { id: event.id, body: event.body, status: event.status });
    }
    case "invalid_key":
      return failStream(model, "invalid_key");
    case "rate_limited":
      return failStream(model, "rate_limited");
    case "error":
      return failStream(model, "error");
    default:
      return model;
  }
}

function cardOf(value: unknown): AgentGatewayCard | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.name !== "string") return null;
  const models = Array.isArray(row.allowed_models)
    ? row.allowed_models.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
  const model = typeof row.model === "string" ? row.model : (models[0] ?? null);
  return {
    id: row.id,
    name: row.name,
    key_hint: typeof row.key_hint === "string" ? row.key_hint : null,
    model,
    allowed_models: models.length > 0 ? models : (model ? [model] : []),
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
      if (model.awaitingChoice) return "Choose a model to start.";
      if (model.openReply !== null) return "Reply in progress.";
      if (model.statusDetail) return model.statusDetail;
      if (model.messages.length > 0) return "The thread is ready.";
      return "No messages yet.";
    default:
      return "No messages yet.";
  }
}
