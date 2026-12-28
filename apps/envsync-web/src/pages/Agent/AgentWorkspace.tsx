import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { ApiRequestError } from "@/api/base";
import { PageShell } from "@/components/PageShell";
import { orgAiProvidersPath } from "@/lib/app-routes";
import {
  agentPostDenial,
  createConversation,
  deleteConversation,
  getConversation,
  loadWorkspace,
  messagesFromApi,
  pinConversationProject,
  probeByokAgent,
  streamConversationMessage,
} from "@/api/byok-agent.api";
import {
  applyAgentStreamEvent,
  applyGatewayHealth,
  applyLoadedThread,
  beginGatewaySwitch,
  beginNewThread,
  beginThreadSwitch,
  canStartNewThread,
  clearConnectKey,
  composerEnabled,
  ConversationPinQueue,
  failStream,
  initialAgentModel,
  prependThreadCard,
  rejectUnstoredTurn,
  resolveContextState,
  startUserMessage,
  streamEventApplies,
  threadActionsLocked,
  threadLoadRetryId,
  workspaceStatusCopy,
  type AgentWorkspaceModel,
} from "@/pages/Agent/agent-model";
import { ToolCard } from "@/pages/Agent/ToolCard";

type AgentWorkspaceProps = {
  /** Static states skip the probe effect so tests can render each data-state. */
  model?: AgentWorkspaceModel;
};

function AgentWorkspaceView({
  model,
  onRetry,
  onSelectGateway,
  onSelectThread,
  onNewThread,
  onSend,
  onPin,
  onDeleteThread,
  onSelectModel,
}: {
  model: AgentWorkspaceModel;
  onRetry?: () => void;
  onSelectGateway?: (gatewayId: string) => void;
  onSelectThread?: (conversationId: string) => void;
  onNewThread?: () => void;
  onSend?: (event: FormEvent<HTMLFormElement>) => void;
  onPin?: (projectId: string) => void;
  onDeleteThread?: (conversationId: string) => void;
  onSelectModel?: (model: string) => void;
}) {
  const canManage = model.state === "permission" ? false : model.canManage;
  const enabled = composerEnabled(model);
  const locked = threadActionsLocked(model);
  const canNewThread = canStartNewThread(model);
  const oneGateway = model.gateways.length === 1;
  const contextState = resolveContextState(model);
  const showProjects = contextState === "list" || contextState === "pinned";
  const streaming = model.openReply !== null;

  return (
    <div
      data-testid="agent-workspace"
      data-state={model.state}
      data-streaming={model.openReply !== null ? "true" : "false"}
      className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)_17rem]"
    >
      <aside
        data-testid="agent-thread-list"
        className="space-y-3 rounded-xl border border-border bg-card p-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-foreground">Threads</h2>
          <button
            type="button"
            data-testid="agent-new-thread"
            disabled={!canNewThread}
            className="rounded-md border border-border px-2 py-1 text-xs text-foreground disabled:cursor-not-allowed disabled:opacity-50"
            onClick={onNewThread}
          >
            New thread
          </button>
        </div>
        {model.conversations.length === 0 ? (
          <p className="text-xs text-muted-foreground">No threads yet.</p>
        ) : (
          <ul className="space-y-1">
            {model.conversations.map((thread) => {
              const selected = thread.id === model.conversationId;
              return (
                <li key={thread.id}>
                  <div className="flex items-start gap-1">
                    <button
                      type="button"
                      data-testid={`agent-thread-${thread.id}`}
                      data-selected={selected ? "true" : "false"}
                      disabled={locked}
                      className="min-w-0 flex-1 rounded-md border border-border px-2 py-1.5 text-left text-sm text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                      onClick={() => onSelectThread?.(thread.id)}
                    >
                      {thread.title}
                    </button>
                    <button
                      type="button"
                      data-testid={`agent-thread-delete-${thread.id}`}
                      disabled={locked}
                      className="rounded-md border border-border px-2 py-1 text-xs text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                      onClick={() => onDeleteThread?.(thread.id)}
                    >
                      Delete
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </aside>
      <section className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
        <div data-testid="agent-thread" className="min-h-36 space-y-2">
          <h2 className="text-sm font-medium text-foreground">Thread</h2>
          <p data-testid="agent-status" className="text-sm text-muted-foreground">{workspaceStatusCopy(model)}</p>
          {model.authorizeUrl ? (
            <a
              data-testid="agent-authorize"
              href={model.authorizeUrl}
              className="text-sm text-foreground underline"
              rel="noreferrer"
            >
              Continue sign-in
            </a>
          ) : null}
          {model.state === "no-key" && canManage ? (
            <Link
              data-testid="agent-connect-provider"
              to={orgAiProvidersPath()}
              className="inline-block text-sm text-foreground underline"
            >
              Connect AI provider
            </Link>
          ) : null}
          {model.state === "no-key" && !canManage ? (
            <p className="text-sm text-muted-foreground">Ask an admin to connect a model.</p>
          ) : null}
          {model.messages.map((message) => (
            <Fragment key={message.id}>
              {(message.toolCalls ?? []).map((card) => (
                <ToolCard key={card.id} card={card} />
              ))}
              <article
                data-testid="agent-message"
                data-role={message.role}
                data-status={message.status ?? "complete"}
                className="rounded-md border border-border px-3 py-2 text-sm text-foreground"
              >
                <p className="text-xs text-muted-foreground">{message.role === "user" ? "You" : "Assistant"}</p>
                <p className="whitespace-pre-wrap">{message.content}</p>
                {message.status === "incomplete" ? (
                  <p className="text-xs text-muted-foreground">Incomplete reply</p>
                ) : null}
              </article>
            </Fragment>
          ))}
          {model.openTools.map((card) => (
            <ToolCard key={card.id} card={card} />
          ))}
          {model.openReply !== null ? (
            <article
              data-testid="agent-open-bubble"
              data-streaming="true"
              data-role="assistant"
              className="rounded-md border border-dashed border-border px-3 py-2 text-sm text-foreground"
            >
              <p className="text-xs text-muted-foreground">Assistant</p>
              <p className="whitespace-pre-wrap">{model.openReply}</p>
            </article>
          ) : null}
          {model.state === "error-with-retry" ? (
            <button
              type="button"
              data-testid="agent-retry"
              className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground"
              onClick={onRetry}
            >
              Retry
            </button>
          ) : null}
        </div>

        <form
          key={model.conversationId ?? `new-${model.selectedGatewayId ?? "none"}`}
          className="space-y-2 border-t border-border pt-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!enabled) return;
            onSend?.(event);
          }}
        >
          <label className="block text-sm font-medium text-foreground" htmlFor="agent-composer">
            Composer
          </label>
          <textarea
            id="agent-composer"
            name="message"
            data-testid="agent-composer"
            data-disabled={enabled ? "false" : "true"}
            disabled={!enabled}
            rows={3}
            placeholder={enabled ? "Message the connected model" : "Connect a model to start"}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground disabled:cursor-not-allowed disabled:opacity-60"
          />
          <button
            type="submit"
            data-testid="agent-send"
            disabled={!enabled}
            className="rounded-md bg-foreground px-3 py-1.5 text-sm text-background disabled:cursor-not-allowed disabled:opacity-50"
          >
            Send
          </button>
        </form>
      </section>

      <aside
        data-testid="agent-context"
        data-context-state={contextState}
        className="space-y-4 rounded-xl border border-border bg-card p-4"
      >
        <div>
          <h2 className="text-sm font-medium text-foreground">Project context</h2>
          {contextState === "loading" ? (
            <p data-testid="agent-context-loading" className="mt-2 text-xs text-muted-foreground">Loading projects.</p>
          ) : null}
          {contextState === "error-with-retry" ? (
            <div className="mt-2 space-y-2">
              <p data-testid="agent-context-error" className="text-xs text-muted-foreground">
                The project context could not be loaded.
              </p>
              <button
                type="button"
                data-testid="agent-context-retry"
                className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground"
                onClick={onRetry}
              >
                Retry
              </button>
            </div>
          ) : null}
          {contextState === "empty" ? (
            <p data-testid="agent-context-empty" className="mt-2 text-xs text-muted-foreground">No project yet</p>
          ) : null}
          {showProjects ? (
            <ul data-testid="agent-projects" className="mt-2 space-y-1">
              {model.projects.map((project) => {
                const pinned = project.id === model.pinnedProjectId;
                return (
                  <li key={project.id}>
                    <button
                      type="button"
                      data-testid={`agent-pin-${project.id}`}
                      data-project-id={project.id}
                      data-pinned={pinned ? "true" : "false"}
                      aria-pressed={pinned}
                      className="w-full rounded-md border border-border px-2 py-1.5 text-left text-sm text-foreground"
                      onClick={() => onPin?.(project.id)}
                    >
                      <span>{project.name}</span>
                      {pinned ? <span className="ml-2 text-xs text-muted-foreground">Pinned</span> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
        <div>
          <h3 className="text-sm font-medium text-foreground">Models</h3>
          {model.awaitingChoice ? (
            <p className="mt-1 text-xs text-muted-foreground">Choose a model to start.</p>
          ) : null}
          {(() => {
            const selected = model.gateways.find((gateway) => gateway.id === model.selectedGatewayId)
              ?? (oneGateway ? model.gateways[0] : undefined);
            const choices = selected?.allowed_models?.length
              ? selected.allowed_models
              : (selected?.model ? [selected.model] : []);
            if (choices.length === 0) return null;
            return (
              <label className="mt-2 block text-xs text-muted-foreground">
                Model
                <select
                  data-testid="agent-model-select"
                  value={model.modelName ?? choices[0] ?? ""}
                  disabled={streaming}
                  className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground disabled:opacity-50"
                  onChange={(event) => onSelectModel?.(event.currentTarget.value)}
                >
                  {choices.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </label>
            );
          })()}
          <ul className="mt-2 space-y-2">
            {model.gateways.map((gateway) => (
              <li key={gateway.id}>
                <button
                  type="button"
                  data-testid={`agent-gateway-${gateway.id}`}
                  disabled={streaming}
                  className="w-full rounded-md border border-border px-2 py-1.5 text-left disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => onSelectGateway?.(gateway.id)}
                >
                  <span className="block text-sm text-foreground">{gateway.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {[gateway.model, gateway.key_hint].filter(Boolean).join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}

function composerText(form: HTMLFormElement) {
  const field = form.elements.namedItem("message");
  return field instanceof HTMLTextAreaElement ? field.value : "";
}

export function AgentWorkspace({ model }: AgentWorkspaceProps) {
  const [live, setLive] = useState(initialAgentModel);
  const current = model ?? live;
  const liveRef = useRef(current);
  const operationRef = useRef(0);
  const pinQueueRef = useRef(new ConversationPinQueue());
  const sendAbortRef = useRef<AbortController | null>(null);
  liveRef.current = current;

  const beginOperation = useCallback(() => {
    sendAbortRef.current?.abort();
    sendAbortRef.current = null;
    pinQueueRef.current.invalidate();
    return ++operationRef.current;
  }, []);

  const publishLoaded = useCallback((next: AgentWorkspaceModel) => {
    const clean = clearConnectKey(next);
    pinQueueRef.current.reset(clean.conversationId, clean.pinnedProjectId);
    setLive(clean);
  }, []);

  useEffect(() => {
    if (model) return;
    const operationId = beginOperation();
    let cancelled = false;
    void (async () => {
      const next = await loadWorkspace();
      if (cancelled || !streamEventApplies(operationId, operationRef.current)) return;
      publishLoaded(next);
    })();
    return () => {
      cancelled = true;
      sendAbortRef.current?.abort();
    };
  }, [model, beginOperation, publishLoaded]);

  const refresh = () => {
    const operationId = beginOperation();
    setLive((prev) => ({ ...prev, state: "loading", probeOk: false, awaitingChoice: false }));
    void loadWorkspace(current.selectedGatewayId ?? undefined).then((next) => {
      if (!streamEventApplies(operationId, operationRef.current)) return;
      publishLoaded(next);
    });
  };

  const publish = (next: AgentWorkspaceModel) => {
    liveRef.current = next;
    setLive(next);
  };

  const openThread = (conversationId: string) => {
    const previousGatewayId = liveRef.current.selectedGatewayId;
    const operationId = beginOperation();
    setLive((prev) => clearConnectKey(beginThreadSwitch(prev, conversationId)));
    void (async () => {
      try {
        const detail = await getConversation(conversationId);
        if (!streamEventApplies(operationId, operationRef.current)) return;
        const loadedGatewayId = !detail.conversation
          ? undefined
          : typeof detail.conversation.gateway_id === "string"
            ? detail.conversation.gateway_id
            : detail.conversation.gateway_id === null
              ? null
              : undefined;
        let probed: AgentWorkspaceModel | null = null;
        if (typeof loadedGatewayId === "string" && loadedGatewayId !== previousGatewayId) {
          probed = await probeByokAgent(loadedGatewayId);
          if (!streamEventApplies(operationId, operationRef.current)) return;
        }
        const pinned = detail.conversation?.project_id ?? null;
        pinQueueRef.current.reset(conversationId, pinned);
        setLive((prev) =>
          clearConnectKey(
            applyLoadedThread(probed ? applyGatewayHealth(prev, probed) : prev, {
              conversationId,
              messages: messagesFromApi(detail.messages),
              pinnedProjectId: pinned,
              gatewayId: loadedGatewayId,
            }),
          ),
        );
      } catch {
        if (!streamEventApplies(operationId, operationRef.current)) return;
        setLive((prev) => ({
          ...prev,
          state: "error-with-retry",
          contextState: "error-with-retry",
        }));
      }
    })();
  };

  const sendText = (text: string) => {
    sendAbortRef.current?.abort();
    const abort = new AbortController();
    sendAbortRef.current = abort;
    const operationId = ++operationRef.current;
    const started = startUserMessage(liveRef.current, text);
    publish(started);
    void (async () => {
      try {
        const bound = started.conversations.find((thread) => thread.id === started.conversationId);
        let conversationId = started.conversationId;
        if (bound && bound.gateway_id !== started.selectedGatewayId) {
          conversationId = null;
        }
        if (!conversationId) {
          const gatewayId = started.selectedGatewayId;
          if (!gatewayId) throw new Error("no gateway");
          const created = await createConversation({
            gateway_id: gatewayId,
            title: text.slice(0, 80),
          });
          if (abort.signal.aborted || !streamEventApplies(operationId, operationRef.current)) return;
          conversationId = created.conversation.id;
          pinQueueRef.current.noteConversation(conversationId);
          const title = created.conversation.title?.trim() || text.slice(0, 80) || "New conversation";
          publish({
            ...prependThreadCard(liveRef.current, {
              id: conversationId,
              title,
              gateway_id: typeof created.conversation.gateway_id === "string"
                ? created.conversation.gateway_id
                : gatewayId,
            }),
            conversationId,
          });
        }
        if (abort.signal.aborted || !streamEventApplies(operationId, operationRef.current)) return;
        await streamConversationMessage(conversationId, text, (event) => {
          if (abort.signal.aborted || !streamEventApplies(operationId, operationRef.current)) return;
          publish(applyAgentStreamEvent(liveRef.current, event));
        }, abort.signal, liveRef.current.modelName);
      } catch (error) {
        if (abort.signal.aborted || !streamEventApplies(operationId, operationRef.current)) return;
        const denial = agentPostDenial(error);
        if (denial) {
          publish(rejectUnstoredTurn(liveRef.current, denial));
          return;
        }
        publish(failStream(liveRef.current, "error"));
      }
    })();
  };

  return (
    <AgentWorkspaceView
      model={current}
      onRetry={
        model
          ? undefined
          : () => {
              const retryId = threadLoadRetryId(liveRef.current);
              if (retryId) {
                openThread(retryId);
                return;
              }
              refresh();
            }
      }
      onSelectGateway={
        model
          ? undefined
          : (gatewayId) => {
              if (liveRef.current.openReply !== null) return;
              const operationId = beginOperation();
              setLive((prev) => clearConnectKey(beginGatewaySwitch(prev, gatewayId)));
              void loadWorkspace(gatewayId).then((next) => {
                if (!streamEventApplies(operationId, operationRef.current)) return;
                publishLoaded(next);
              });
            }
      }
      onSelectThread={
        model
          ? undefined
          : (conversationId) => {
              if (threadActionsLocked(liveRef.current)) return;
              if (conversationId === liveRef.current.conversationId) return;
              openThread(conversationId);
            }
      }
      onNewThread={
        model
          ? undefined
          : () => {
              if (!canStartNewThread(liveRef.current)) return;
              const gatewayId = liveRef.current.selectedGatewayId;
              if (!gatewayId) return;
              const operationId = beginOperation();
              setLive((prev) => clearConnectKey(beginNewThread(prev)));
              void createConversation({ gateway_id: gatewayId })
                .then((created) => {
                  if (!streamEventApplies(operationId, operationRef.current)) return;
                  const id = created.conversation.id;
                  const title = created.conversation.title?.trim() || "New conversation";
                  pinQueueRef.current.reset(id, created.conversation.project_id ?? null);
                  setLive((prev) =>
                    clearConnectKey({
                      ...prependThreadCard(prev, {
                        id,
                        title,
                        gateway_id: created.conversation.gateway_id ?? gatewayId,
                      }),
                      state: prev.probeOk ? "empty" : prev.state,
                      conversationId: id,
                      messages: [],
                      pinnedProjectId: created.conversation.project_id ?? null,
                      openReply: null,
                      openTools: [],
                      contextState: null,
                    }),
                  );
                })
                .catch(() => {
                  if (!streamEventApplies(operationId, operationRef.current)) return;
                  setLive((prev) => ({ ...prev, state: "error-with-retry" }));
                });
            }
      }
      onSend={
        model
          ? undefined
          : (event) => {
              const text = composerText(event.currentTarget).trim();
              if (!text) return;
              const field = event.currentTarget.elements.namedItem("message");
              if (field instanceof HTMLTextAreaElement) field.value = "";
              sendText(text);
            }
      }
      onSelectModel={
        model
          ? undefined
          : (name) => {
              setLive((prev) => ({ ...prev, modelName: name }));
            }
      }
      onDeleteThread={
        model
          ? undefined
          : (conversationId) => {
              if (threadActionsLocked(liveRef.current)) return;
              const operationId = beginOperation();
              void deleteConversation(conversationId)
                .then(() => {
                  if (!streamEventApplies(operationId, operationRef.current)) return;
                  const remaining = liveRef.current.conversations.filter((thread) => thread.id !== conversationId);
                  const deletedCurrent = liveRef.current.conversationId === conversationId;
                  const nextId = deletedCurrent ? (remaining[0]?.id ?? null) : liveRef.current.conversationId;
                  setLive((prev) => ({
                    ...prev,
                    conversations: remaining,
                    conversationId: nextId,
                    messages: deletedCurrent ? [] : prev.messages,
                    pinnedProjectId: deletedCurrent ? null : prev.pinnedProjectId,
                  }));
                  if (deletedCurrent && nextId) openThread(nextId);
                })
                .catch(() => {
                  if (!streamEventApplies(operationId, operationRef.current)) return;
                  setLive((prev) => ({ ...prev, state: "error-with-retry" }));
                });
            }
      }
      onPin={
        model
          ? undefined
          : (projectId) => {
              const conversationId = liveRef.current.conversationId;
              if (!conversationId) return;
              setLive((prev) => ({ ...prev, pinnedProjectId: projectId }));
              pinQueueRef.current.pin(
                conversationId,
                projectId,
                async (id, pinned) => {
                  const saved = await pinConversationProject(id, pinned);
                  return saved.conversation.project_id;
                },
                (result) => {
                  if (liveRef.current.conversationId !== conversationId) return;
                  if (result.ok) {
                    setLive((prev) => ({
                      ...prev,
                      pinnedProjectId: result.projectId,
                      contextState: null,
                    }));
                    return;
                  }
                  const missing = result.error instanceof ApiRequestError && result.error.status === 404;
                  setLive((prev) => ({
                    ...prev,
                    pinnedProjectId: result.projectId,
                    contextState: missing ? "error-with-retry" : prev.contextState,
                  }));
                },
              );
            }
      }
    />
  );
}

export default function AgentPage() {
  return (
    <PageShell
      title="Threads"
      description="Chat with a connected model in your own threads."
    >
      <AgentWorkspace />
    </PageShell>
  );
}
