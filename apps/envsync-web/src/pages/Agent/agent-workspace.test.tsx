import { describe, expect, mock, test } from "bun:test";

// The generated SDK ships as dist/. PageShell imports the constructor; queries stay disabled.
mock.module("@envsync-cloud/envsync-ts-sdk", () => {
  const cache = new Map<string, unknown>();
  return new Proxy(
    { __esModule: true },
    {
      get(target, prop) {
        if (typeof prop === "string" && prop in target) {
          return (target as Record<string, unknown>)[prop];
        }
        if (typeof prop !== "string") return undefined;
        let value = cache.get(prop);
        if (!value) {
          value = class MockSdkExport {
            constructor(..._args: unknown[]) {}
          };
          cache.set(prop, value);
        }
        return value;
      },
    },
  );
});

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import { AI_GATEWAYS_PATH, connectGatewayBody } from "@/api/byok-agent.api";
import { AGENT_ACCESS_NAV_ITEMS } from "@/lib/shell-context";
import { coreWebModules } from "@/modules/core-modules";
import { getWebNavItems, getWebRoutes } from "@/modules/load-modules";
import {
  appendStreamToken,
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
  finishStream,
  initialAgentModel,
  modelFromProbe,
  prependThreadCard,
  rejectUnstoredTurn,
  safeAuthorizeUrl,
  startUserMessage,
  streamEventApplies,
  threadActionsLocked,
  threadChangesGateway,
  threadLoadRetryId,
  toolCardFromApi,
  type AgentWorkspaceModel,
} from "@/pages/Agent/agent-model";
import AgentPage, { AgentWorkspace } from "@/pages/Agent/AgentWorkspace";

const SENTINEL = "sk-sentinel-cln201-sheet-key";

if (typeof globalThis.localStorage === "undefined") {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
      key: (index: number) => [...store.keys()][index] ?? null,
      get length() {
        return store.size;
      },
    },
  });
}

function renderAt(path: string, node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(MemoryRouter, { initialEntries: [path] }, node),
    ),
  );
}

function renderWorkspace(model: AgentWorkspaceModel) {
  return renderAt("/agent", createElement(AgentWorkspace, { model }));
}

function composerTag(html: string) {
  return html.match(/<textarea[^>]*data-testid="agent-composer"[^>]*>/)?.[0] ?? "";
}

function hasDisabledAttribute(tag: string) {
  return /(?:^|\s)disabled(?:=|"|\s|>|$)/.test(tag);
}

function expectRegions(html: string, state: string, disabled: boolean) {
  expect(html).toContain('data-testid="agent-workspace"');
  expect(html).toContain(`data-state="${state}"`);
  expect(html).toContain('data-testid="agent-thread"');
  expect(html).toContain('data-testid="agent-composer"');
  expect(html).toContain('data-testid="agent-context"');
  const composer = composerTag(html);
  expect(composer).toContain(`data-disabled="${disabled ? "true" : "false"}"`);
  expect(hasDisabledAttribute(composer)).toBe(disabled);
}

describe("agent workspace", () => {
  test("threads never render the connect sheet or a provider key", () => {
    const dirty = {
      ...modelFromProbe(409, { code: "no_key", can_manage: true, gateways: [], projects: [] }),
      keyDraft: SENTINEL,
    };
    const request = connectGatewayBody({
      name: dirty.connectName,
      provider: dirty.connectProvider,
      model: dirty.connectModel,
      daily_spend_cap: dirty.connectSpend,
      provider_key: SENTINEL,
    });
    expect(AI_GATEWAYS_PATH).toBe("/api/ai/gateways");
    expect(request.provider_key).toBe(SENTINEL);
    expect(JSON.stringify(request).includes(SENTINEL)).toBe(true);

    const cleared = clearConnectKey(dirty);
    expect(cleared.keyDraft).toBe("");
    const html = renderWorkspace(cleared);
    expect(html.includes(SENTINEL)).toBe(false);
    expect(html.includes('data-testid="agent-connect-sheet"')).toBe(false);
    expect(html.includes('data-testid="agent-connect-key"')).toBe(false);
    expect(html).toContain('data-testid="agent-connect-provider"');
    expect(html).toContain('href="/org/ai-providers"');
    expect(html).toContain("Connect AI provider");
  });

  test("workspace states", () => {
    const routes = getWebRoutes(coreWebModules);
    expect(routes.some((route) => route.id === "byok-agent" && route.path === "agent")).toBe(true);
    expect(routes.some((route) => route.id === "ai-gateway" && route.path === "org/ai-providers")).toBe(true);
    expect(routes.some((route) => route.id === "org-agent-workspace" && route.path === "org/agent-workspace")).toBe(true);

    const items = getWebNavItems(coreWebModules);
    expect(AGENT_ACCESS_NAV_ITEMS.map((item) => item.id)).toEqual([
      "agent-vault",
      "mcp-agents",
      "byok-agent",
      "ai-gateway",
      "agent-workspace",
    ]);
    expect(AGENT_ACCESS_NAV_ITEMS.map((item) => item.href)).toEqual([
      "/org/agent-access",
      "/org/mcp-agents",
      "/agent",
      "/org/ai-providers",
      "/org/agent-workspace",
    ]);
    expect(items.find((item) => item.id === "byok-agent")?.name).toBe("Threads");
    expect(items.find((item) => item.id === "ai-gateway")?.name).toBe("AI Providers");
    expect(items.find((item) => item.id === "ai-gateway")?.href).toBe("/org/ai-providers");

    const agent = renderAt("/agent", createElement(AgentPage));
    expectRegions(agent, "loading", true);
    expect(agent).toContain("Checking the connected model.");
    expect(agent).toContain('data-testid="agent-workspace"');
    expect(agent).toContain("Threads");
    expect(agent).toContain('data-testid="agent-thread-list"');
    expect(agent.includes('data-testid="agent-connect-sheet"')).toBe(false);

    const loading = renderWorkspace(initialAgentModel());
    expectRegions(loading, "loading", true);

    const ready = modelFromProbe(200, {
      code: "ok",
      ok: true,
      can_manage: true,
      gateway: { id: "gw-1", name: "OpenAI", key_hint: "only", model: "gpt-4o-mini" },
      gateways: [{ id: "gw-1", name: "OpenAI", key_hint: "only", model: "gpt-4o-mini" }],
      projects: [{ id: "proj-1", name: "Billing" }],
    });
    const readyHtml = renderWorkspace(ready);
    expectRegions(readyHtml, "empty", false);
    expect(readyHtml).toContain("No messages yet.");
    expect(readyHtml).toContain('data-testid="agent-model-select"');
    expect(readyHtml).toContain("gpt-4o-mini");
    expect(readyHtml.includes("Selected automatically")).toBe(false);
    expect(readyHtml).toContain("Billing");
    expect(readyHtml).toContain('data-testid="agent-send"');
    expect(readyHtml).toContain('data-testid="agent-thread-list"');
    expect(readyHtml).toContain("No threads yet.");
    expect(readyHtml.includes('data-testid="agent-connect-sheet"')).toBe(false);

    const choice = modelFromProbe(200, {
      code: "select_gateway",
      ok: false,
      can_manage: true,
      gateways: [
        { id: "gw-a", name: "Primary", key_hint: "only", model: "gpt-4o-mini" },
        { id: "gw-b", name: "Secondary", key_hint: "-key", model: "gpt-4o-mini" },
      ],
      projects: [],
    });
    const choiceHtml = renderWorkspace(choice);
    expectRegions(choiceHtml, "empty", true);
    expect(choiceHtml).toContain("Choose a model to start.");
    expect(choiceHtml).toContain("Primary");
    expect(choiceHtml).toContain("Secondary");
    expect(choiceHtml).toContain("only");
    expect(choiceHtml).toContain("-key");
    expect(choiceHtml).toContain('data-testid="agent-gateway-gw-a"');
    expect(choice.probeOk).toBe(false);

    const member = renderWorkspace(modelFromProbe(409, {
      code: "no_key",
      can_manage: false,
      gateways: [],
      projects: [],
    }));
    expectRegions(member, "no-key", true);
    expect(member).toContain("No provider key is connected.");
    expect(member).toContain("Ask an admin to connect a model.");
    expect(member.includes('data-testid="agent-connect-key"')).toBe(false);
    expect(member.includes('data-testid="agent-connect-sheet"')).toBe(false);

    const manager = renderWorkspace(modelFromProbe(409, {
      code: "no_key",
      can_manage: true,
      gateways: [],
      projects: [{ id: "proj-2", name: "API" }],
    }));
    expectRegions(manager, "no-key", true);
    expect(manager).toContain("No provider key is connected.");
    expect(manager.includes("Ask an admin to connect a model.")).toBe(false);
    expect(manager).toContain("Connect AI provider");
    expect(manager).toContain('data-testid="agent-connect-provider"');
    expect(manager).toContain('href="/org/ai-providers"');
    expect(manager.includes('data-testid="agent-connect-key"')).toBe(false);
    expect(manager.includes('data-testid="agent-connect-sheet"')).toBe(false);

    const invalid = renderWorkspace(modelFromProbe(422, { code: "invalid_key", can_manage: true }));
    expectRegions(invalid, "invalid-key", true);
    expect(invalid).toContain("The provider key was rejected.");
    expect(invalid.includes('data-testid="agent-connect-key"')).toBe(false);

    const limited = renderWorkspace(modelFromProbe(429, { code: "rate_limited", can_manage: true }));
    expectRegions(limited, "rate-limited", true);
    expect(limited).toContain("The provider is rate limiting requests.");

    const failed = renderWorkspace(modelFromProbe(502, { code: "probe_failed", can_manage: true }));
    expectRegions(failed, "error-with-retry", true);
    expect(failed).toContain("The workspace could not be loaded.");
    expect(failed).toContain('data-testid="agent-retry"');

    const forbidden = renderWorkspace(modelFromProbe(403, {
      code: "ai_agent_forbidden",
      can_manage: true,
    }));
    expectRegions(forbidden, "permission", true);
    expect(forbidden).toContain("You do not have permission to use the AI gateway.");
    expect(forbidden.includes('data-testid="agent-connect-key"')).toBe(false);
    expect(forbidden.includes('data-testid="agent-connect-sheet"')).toBe(false);
  });

  test("streaming reply stays in the thread", () => {
    const ready = modelFromProbe(200, {
      code: "ok",
      ok: true,
      can_manage: true,
      gateway: { id: "gw-1", name: "OpenAI", key_hint: "only", model: "gpt-4o-mini" },
      gateways: [{ id: "gw-1", name: "OpenAI", key_hint: "only", model: "gpt-4o-mini" }],
      projects: [{ id: "proj-1", name: "Billing" }],
    });

    let streaming = startUserMessage(ready, "How do I rotate this key?");
    streaming = appendStreamToken(streaming, "Open ");
    streaming = appendStreamToken(streaming, "the thread.");
    const openHtml = renderWorkspace(streaming);
    expect(openHtml).toContain('data-testid="agent-open-bubble"');
    expect(openHtml).toContain('data-streaming="true"');
    expect(openHtml).toContain("How do I rotate this key?");
    expect(openHtml).toContain("Open the thread.");
    expect(openHtml).toContain("Reply in progress.");
    expect(hasDisabledAttribute(composerTag(openHtml))).toBe(true);
    expect(openHtml.includes(SENTINEL)).toBe(false);

    let thread = finishStream(streaming, {
      id: "asst-1",
      body: "Open the thread.",
      status: "complete",
    });
    const finished = renderWorkspace(thread);
    expect(finished.includes('data-testid="agent-open-bubble"')).toBe(false);
    expect(finished).toContain('data-role="assistant"');
    expect(finished).toContain('data-status="complete"');
    expect(finished).toContain("Open the thread.");
    expect(finished).toContain("How do I rotate this key?");

    thread = startUserMessage(thread, "Will it stay?");
    thread = appendStreamToken(thread, "Yes. ");
    thread = appendStreamToken(thread, "It stays.");
    const secondOpen = renderWorkspace(thread);
    expect(secondOpen).toContain('data-testid="agent-open-bubble"');
    expect(secondOpen).toContain("Yes. It stays.");
    expect(secondOpen).toContain("Open the thread.");
    thread = finishStream(thread, { id: "asst-2", body: "Yes. It stays.", status: "complete" });
    const twoTurn = renderWorkspace(thread);
    expect(twoTurn.match(/data-role="user"/g)?.length).toBe(2);
    expect(twoTurn.match(/data-role="assistant"/g)?.length).toBe(2);
    expect(twoTurn).toContain("How do I rotate this key?");
    expect(twoTurn).toContain("Open the thread.");
    expect(twoTurn).toContain("Will it stay?");
    expect(twoTurn).toContain("Yes. It stays.");
    expect(twoTurn).toContain("The thread is ready.");
    expect(twoTurn.includes(SENTINEL)).toBe(false);
    expect(twoTurn.includes('data-testid="agent-open-bubble"')).toBe(false);

    const invalid = renderWorkspace(failStream(thread, "invalid_key"));
    expect(invalid).toContain('data-state="invalid-key"');
    expect(invalid).toContain("The provider key was rejected.");
    expect(invalid).toContain("How do I rotate this key?");
    expect(invalid).toContain("Yes. It stays.");
    expect(invalid.includes(SENTINEL)).toBe(false);

    const limited = renderWorkspace(failStream(thread, "rate_limited"));
    expect(limited).toContain('data-state="rate-limited"');
    expect(limited).toContain("The provider is rate limiting requests.");
    expect(limited).toContain("How do I rotate this key?");
    expect(limited).toContain("Open the thread.");
    expect(limited).toContain("Will it stay?");
    expect(limited).toContain("Yes. It stays.");
    expect(limited.includes('data-testid="agent-retry"')).toBe(false);
    expect(limited.includes(SENTINEL)).toBe(false);

    let dropped = startUserMessage(thread, "Continue");
    dropped = appendStreamToken(dropped, "Partial");
    dropped = failStream(dropped, "error");
    const errored = renderWorkspace(dropped);
    expect(errored).toContain('data-state="error-with-retry"');
    expect(errored).toContain('data-testid="agent-retry"');
    expect(errored).toContain("The workspace could not be loaded.");
    expect(errored).toContain('data-status="incomplete"');
    expect(errored).toContain("Partial");
    expect(errored).toContain("Incomplete reply");
    expect(errored).toContain("How do I rotate this key?");
    expect(errored).toContain("Yes. It stays.");
    expect(errored).toContain("Continue");
    expect(errored).toContain('data-context-state="list"');
    expect(errored).toContain("Billing");
    expect(errored.includes("The project context could not be loaded.")).toBe(false);
    expect(errored.includes(SENTINEL)).toBe(false);

    const emptyFail = renderWorkspace(failStream(
      { ...initialAgentModel(), state: "empty", probeOk: true, openReply: "Partial" },
      "error",
    ));
    expect(emptyFail).toContain('data-context-state="empty"');
    expect(emptyFail).toContain("No project yet");
    expect(emptyFail.includes("The project context could not be loaded.")).toBe(false);
  });

  test("a stream event applies only to the operation that started it", () => {
    expect(streamEventApplies(1, 1)).toBe(true);
    expect(streamEventApplies(1, 2)).toBe(false);
    const started = startUserMessage(
      { ...initialAgentModel(), state: "empty", probeOk: true, conversationId: "c-1" },
      "Second reply",
    );
    const stale = streamEventApplies(1, 2) ? failStream(started, "error") : started;
    expect(stale.openReply).toBe("");
    expect(stale.state).toBe("empty");
    expect(stale.messages.at(-1)?.content).toBe("Second reply");
  });

  test("a json denial drops the unstored user turn and shows the server message", () => {
    const ready = {
      ...modelFromProbe(200, {
        code: "ok",
        ok: true,
        can_manage: true,
        gateway: { id: "gw-1", name: "OpenAI", key_hint: "only", model: "gpt-4o-mini" },
        gateways: [{ id: "gw-1", name: "OpenAI", key_hint: "only", model: "gpt-4o-mini" }],
        projects: [],
      }),
      conversationId: "c-1",
    };
    const earlier = finishStream(startUserMessage(ready, "Earlier"), {
      id: "asst-1",
      body: "Answer",
      status: "complete",
    });
    const started = startUserMessage(earlier, "Please answer");
    expect(started.messages.at(-1)?.content).toBe("Please answer");

    const stepUp = rejectUnstoredTurn(started, {
      message: "Step-up authentication is required.",
      authorizeUrl: "https://atrium.example/oauth/authorize?prompt=login",
    });
    expect(stepUp.messages.map((message) => message.content)).toEqual(["Earlier", "Answer"]);
    expect(stepUp.openReply).toBe(null);
    expect(stepUp.state).toBe("empty");
    const stepHtml = renderWorkspace(stepUp);
    expect(stepHtml).toContain("Step-up authentication is required.");
    expect(stepHtml.includes("Please answer")).toBe(false);
    expect(stepHtml.includes("The workspace could not be loaded.")).toBe(false);
    expect(stepHtml).toContain('data-testid="agent-authorize"');
    expect(stepHtml).toContain("https://atrium.example/oauth/authorize?prompt=login");
    expect(stepHtml).toContain("Earlier");
    expect(stepHtml).toContain("Answer");

    const spend = rejectUnstoredTurn(started, {
      message: "The daily spend cap has been reached.",
    });
    const spendHtml = renderWorkspace(spend);
    expect(spendHtml).toContain("The daily spend cap has been reached.");
    expect(spendHtml.includes("Please answer")).toBe(false);
    expect(spendHtml.includes('data-testid="agent-authorize"')).toBe(false);

    const group = rejectUnstoredTurn(started, {
      message: "Your auth group may not use this gateway.",
    });
    expect(renderWorkspace(group)).toContain("Your auth group may not use this gateway.");
    expect(group.messages.map((message) => message.content)).toEqual(["Earlier", "Answer"]);

    expect(safeAuthorizeUrl("javascript:alert(1)")).toBe(null);
    const blocked = rejectUnstoredTurn(started, {
      message: "Step-up authentication is required.",
      authorizeUrl: "javascript:alert(1)",
    });
    expect(blocked.authorizeUrl).toBe(null);
    expect(renderWorkspace(blocked).includes("javascript:")).toBe(false);
  });

  test("tool card and context panel", () => {
    const CARD_SECRET = "sk-sentinel-cln206-card-secret";
    const ready = modelFromProbe(200, {
      code: "ok",
      ok: true,
      can_manage: true,
      gateway: { id: "gw-1", name: "OpenAI", key_hint: "only", model: "gpt-4o-mini" },
      gateways: [{ id: "gw-1", name: "OpenAI", key_hint: "only", model: "gpt-4o-mini" }],
      projects: [],
    });

    const emptyHtml = renderWorkspace(ready);
    expect(emptyHtml).toContain('data-testid="agent-context"');
    expect(emptyHtml).toContain('data-context-state="empty"');
    expect(emptyHtml).toContain("No project yet");
    expect(emptyHtml.includes(CARD_SECRET)).toBe(false);

    const loadingHtml = renderWorkspace(initialAgentModel());
    expect(loadingHtml).toContain('data-context-state="loading"');
    expect(loadingHtml).toContain("Loading projects.");
    expect(loadingHtml.includes("No project yet")).toBe(false);

    const errorHtml = renderWorkspace(modelFromProbe(502, { code: "probe_failed", can_manage: true }));
    expect(errorHtml).toContain('data-context-state="error-with-retry"');
    expect(errorHtml).toContain('data-testid="agent-context-retry"');
    expect(errorHtml).toContain("The project context could not be loaded.");
    expect(errorHtml.includes("No project yet")).toBe(false);

    const pinnedHtml = renderWorkspace({
      ...ready,
      projects: [
        { id: "proj-1", name: "Billing" },
        { id: "proj-2", name: "Ledger" },
      ],
      pinnedProjectId: "proj-1",
    });
    expect(pinnedHtml).toContain('data-context-state="pinned"');
    expect(pinnedHtml).toContain('data-testid="agent-pin-proj-1"');
    expect(pinnedHtml).toContain('data-pinned="true"');
    expect(pinnedHtml).toContain('data-testid="agent-pin-proj-2"');
    expect(pinnedHtml).toContain('data-pinned="false"');
    expect(pinnedHtml).toContain("Billing");
    expect(pinnedHtml).toContain("Pinned");
    expect(pinnedHtml.includes("No project yet")).toBe(false);

    const parsed = toolCardFromApi({
      id: "call-1",
      name: "get_project",
      status: "complete",
      project: {
        id: "proj-north",
        name: "Northwind",
        environments: ["production"],
        secret: CARD_SECRET,
        public_key: CARD_SECRET,
      },
      projects: null,
      secret: CARD_SECRET,
      public_key: CARD_SECRET,
    });
    expect(parsed).not.toBeNull();
    expect(JSON.stringify(parsed).includes(CARD_SECRET)).toBe(false);

    let thread = startUserMessage(ready, "Show the project");
    thread = applyAgentStreamEvent(thread, {
      type: "tool",
      tool: {
        id: "call-1",
        name: "get_project",
        status: "running",
        code: null,
        project: null,
        projects: null,
      },
    });
    const runningHtml = renderWorkspace(thread);
    expect(runningHtml).toContain('data-testid="agent-tool-card"');
    expect(runningHtml).toContain('data-status="running"');
    expect(runningHtml).toContain("Running get_project");
    expect(runningHtml.indexOf("Show the project")).toBeLessThan(runningHtml.indexOf('data-testid="agent-tool-card"'));
    expect(runningHtml.includes("Northwind")).toBe(false);
    expect(runningHtml.includes(CARD_SECRET)).toBe(false);

    thread = applyAgentStreamEvent(thread, { type: "tool", tool: parsed! });
    const namedHtml = renderWorkspace(thread);
    expect(namedHtml).toContain('data-status="complete"');
    expect(namedHtml).toContain("Northwind");
    expect(namedHtml).toContain("proj-north");
    expect(namedHtml).toContain("production");
    expect(namedHtml.includes(CARD_SECRET)).toBe(false);
    expect(namedHtml.includes("public_key")).toBe(false);

    thread = applyAgentStreamEvent(thread, {
      type: "done",
      id: "asst-1",
      body: "The project is ready.",
      status: "complete",
    });
    const settled = renderWorkspace(thread);
    const userAt = settled.indexOf("Show the project");
    const cardAt = settled.indexOf('data-testid="agent-tool-card"');
    const assistantAt = settled.indexOf("The project is ready.");
    expect(userAt).toBeGreaterThan(-1);
    expect(userAt).toBeLessThan(cardAt);
    expect(cardAt).toBeLessThan(assistantAt);
    expect(settled).toContain("Northwind");
    expect(settled.includes('data-status="running"')).toBe(false);
    expect(settled.includes(CARD_SECRET)).toBe(false);
    expect(settled.includes(SENTINEL)).toBe(false);
  });

  test("lists member threads and keeps the selected thread's messages", () => {
    const ready = {
      ...modelFromProbe(200, {
        code: "ok",
        ok: true,
        can_manage: true,
        gateway: { id: "gw-1", name: "OpenAI", key_hint: "only", model: "gpt-4o-mini" },
        gateways: [{ id: "gw-1", name: "OpenAI", key_hint: "only", model: "gpt-4o-mini" }],
        projects: [{ id: "proj-1", name: "Billing" }],
      }),
      conversations: [
        { id: "c-1", title: "Rotate keys", gateway_id: "gw-1" },
        { id: "c-2", title: "Spend cap", gateway_id: "gw-1" },
      ],
      conversationId: "c-1",
      messages: [
        { id: "m-1", role: "user" as const, content: "Hello from thread one", status: "complete" as const },
      ],
    };
    const html = renderWorkspace(ready);
    expect(html).toContain('data-testid="agent-thread-list"');
    expect(html).toContain('data-testid="agent-thread-c-1"');
    expect(html).toContain('data-testid="agent-thread-c-2"');
    expect(html).toContain('data-testid="agent-thread-delete-c-1"');
    expect(html).toContain('data-testid="agent-thread-delete-c-2"');
    expect(html).toContain('data-selected="true"');
    expect(html).toContain('data-testid="agent-model-select"');
    expect(html).toContain("Rotate keys");
    expect(html).toContain("Spend cap");
    expect(html).toContain("Hello from thread one");
    expect(html).toContain('data-testid="agent-new-thread"');
    expect(html.includes('data-testid="agent-connect-sheet"')).toBe(false);
    expect(html.includes(SENTINEL)).toBe(false);

    const other = renderWorkspace({
      ...ready,
      conversationId: "c-2",
      messages: [
        { id: "m-2", role: "user" as const, content: "Hello from thread two", status: "complete" as const },
      ],
    });
    expect(other).toContain("Hello from thread two");
    expect(other.includes("Hello from thread one")).toBe(false);
    expect(other).toContain("Rotate keys");
    expect(other).toContain("Spend cap");
  });

  test("switching threads drops the previous messages before the next load", () => {
    const ready = {
      ...modelFromProbe(200, {
        code: "ok",
        ok: true,
        can_manage: true,
        gateway: { id: "gw-1", name: "OpenAI", key_hint: "only", model: "gpt-4o-mini" },
        gateways: [{ id: "gw-1", name: "OpenAI", key_hint: "only", model: "gpt-4o-mini" }],
        projects: [{ id: "proj-1", name: "Billing" }],
      }),
      conversations: [
        { id: "c-1", title: "Rotate keys", gateway_id: "gw-1" },
        { id: "c-2", title: "Spend cap", gateway_id: "gw-1" },
      ],
      conversationId: "c-1",
      messages: [
        { id: "m-1", role: "user" as const, content: "Hello from thread one", status: "complete" as const },
      ],
    };

    const switching = beginThreadSwitch(
      { ...ready, openReply: "stale stream", openTools: [] },
      "c-2",
    );
    expect(switching.conversationId).toBe("c-2");
    expect(switching.messages).toEqual([]);
    expect(switching.openReply).toBe(null);
    expect(switching.state).toBe("loading");
    const switchingHtml = renderWorkspace(switching);
    expect(switchingHtml.includes("Hello from thread one")).toBe(false);
    expect(switchingHtml.includes("stale stream")).toBe(false);

    const loaded = applyLoadedThread(switching, {
      conversationId: "c-2",
      messages: [
        { id: "m-2", role: "user", content: "Hello from thread two", status: "complete" },
      ],
      pinnedProjectId: null,
      gatewayId: "gw-1",
    });
    expect(loaded.state).toBe("empty");
    expect(loaded.probeOk).toBe(true);
    const loadedHtml = renderWorkspace(loaded);
    expect(loadedHtml).toContain("Hello from thread two");
    expect(loadedHtml.includes("Hello from thread one")).toBe(false);

    const rejected = beginThreadSwitch({ ...ready, state: "invalid-key", probeOk: false }, "c-2");
    expect(rejected.state).toBe("invalid-key");
    expect(applyLoadedThread(rejected, {
      conversationId: "c-2",
      messages: [],
      pinnedProjectId: null,
    }).probeOk).toBe(false);

    const creating = beginNewThread({ ...ready, openReply: "stale stream" });
    expect(creating.messages).toEqual([]);
    expect(creating.openReply).toBe(null);
    expect(creating.state).toBe("loading");
    expect(creating.conversationId).toBe(null);

    const switchedGateway = beginGatewaySwitch(ready, "gw-2");
    expect(switchedGateway.selectedGatewayId).toBe("gw-2");
    expect(switchedGateway.conversationId).toBe(null);
    expect(switchedGateway.messages).toEqual([]);
    expect(switchedGateway.state).toBe("loading");
    expect(composerEnabled(ready)).toBe(true);
    expect(composerEnabled({
      ...ready,
      conversations: [{ id: "c-1", title: "Rotate keys", gateway_id: null }],
    })).toBe(false);

    const detached = applyLoadedThread(ready, {
      conversationId: "c-1",
      messages: ready.messages,
      pinnedProjectId: "proj-1",
      gatewayId: null,
    });
    expect(detached.conversations.find((thread) => thread.id === "c-1")?.gateway_id).toBe(null);
    expect(detached.selectedGatewayId).toBe("gw-1");
    expect(composerEnabled(detached)).toBe(false);

    expect(threadChangesGateway(ready, "gw-2")).toBe(true);
    expect(threadChangesGateway(ready, "gw-1")).toBe(false);
    expect(threadChangesGateway(ready, null)).toBe(false);
    const recovered = applyLoadedThread(
      applyGatewayHealth(
        { ...ready, probeOk: false, state: "invalid-key" },
        { ...ready, probeOk: true, state: "empty", selectedGatewayId: "gw-2", modelName: "gpt-4o" },
      ),
      {
        conversationId: "c-2",
        messages: [{ id: "m-2", role: "user", content: "From B", status: "complete" }],
        pinnedProjectId: null,
        gatewayId: "gw-2",
      },
    );
    expect(recovered.probeOk).toBe(true);
    expect(recovered.selectedGatewayId).toBe("gw-2");
    expect(composerEnabled(recovered)).toBe(true);

    const created = prependThreadCard(ready, { id: "c-new", title: "Hello", gateway_id: "gw-1" });
    expect(created.conversations.map((thread) => thread.id)).toEqual(["c-new", "c-1", "c-2"]);

    const failedLoad = {
      ...ready,
      state: "error-with-retry" as const,
      contextState: "error-with-retry" as const,
      conversationId: "c-2",
      messages: [],
    };
    expect(threadLoadRetryId(failedLoad)).toBe("c-2");
    expect(threadLoadRetryId({ ...failedLoad, conversations: [] })).toBe(null);
    expect(threadLoadRetryId({ ...ready, state: "error-with-retry", contextState: "list" })).toBe(null);

    expect(threadActionsLocked(switching)).toBe(true);
    expect(threadActionsLocked(switchedGateway)).toBe(true);
    expect(canStartNewThread(switchedGateway)).toBe(false);
    expect(canStartNewThread(ready)).toBe(true);
    const gatewaySwitchHtml = renderWorkspace(switchedGateway);
    expect(hasDisabledAttribute(gatewaySwitchHtml.match(/<button[^>]*data-testid="agent-new-thread"[^>]*>/)?.[0] ?? "")).toBe(true);
    expect(hasDisabledAttribute(gatewaySwitchHtml.match(/<button[^>]*data-testid="agent-thread-c-1"[^>]*>/)?.[0] ?? "")).toBe(true);

    const streaming = startUserMessage(ready, "Stay on this thread");
    expect(threadActionsLocked(streaming)).toBe(true);
    expect(canStartNewThread(streaming)).toBe(false);
    const streamingHtml = renderWorkspace(streaming);
    expect(hasDisabledAttribute(streamingHtml.match(/<button[^>]*data-testid="agent-thread-c-2"[^>]*>/)?.[0] ?? "")).toBe(true);
    expect(hasDisabledAttribute(streamingHtml.match(/<button[^>]*data-testid="agent-new-thread"[^>]*>/)?.[0] ?? "")).toBe(true);
    expect(hasDisabledAttribute(streamingHtml.match(/<button[^>]*data-testid="agent-gateway-gw-1"[^>]*>/)?.[0] ?? "")).toBe(true);
  });

  test("pin writes are serialized and stay on their conversation", async () => {
    const flushUntil = async (ready: () => boolean) => {
      for (let i = 0; i < 20; i += 1) {
        if (ready()) return;
        await Promise.resolve();
      }
    };

    const queue = new ConversationPinQueue();
    queue.reset("c1", "a");
    const sent: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const results: string[] = [];
    const record = (result: { ok: boolean; projectId: string | null }) => {
      results.push(`${result.ok ? "ok" : "err"}:${result.projectId ?? ""}`);
    };

    queue.pin("c1", "x", async () => {
      sent.push("x");
      await gate;
      return "x";
    }, record);
    await flushUntil(() => sent.length > 0);
    expect(sent).toEqual(["x"]);
    queue.pin("c1", "y", async () => {
      sent.push("y");
      throw Object.assign(new Error("missing"), { status: 404 });
    }, record);
    expect(sent).toEqual(["x"]);
    release();
    await queue.settled();
    expect(sent).toEqual(["x", "y"]);
    expect(results).toEqual(["err:x"]);
    expect(queue.confirmedProjectId()).toBe("x");

    const failed = new ConversationPinQueue();
    failed.reset("c1", "a");
    let releaseFail: () => void = () => {};
    const failGate = new Promise<void>((resolve) => {
      releaseFail = resolve;
    });
    const failedResults: string[] = [];
    let failStarted = false;
    failed.pin("c1", "x", async () => {
      failStarted = true;
      await failGate;
      throw new Error("x failed");
    }, (result) => {
      failedResults.push(result.projectId ?? "");
    });
    await flushUntil(() => failStarted);
    failed.pin("c1", "y", async () => {
      throw new Error("y failed");
    }, (result) => {
      failedResults.push(result.projectId ?? "none");
    });
    releaseFail();
    await failed.settled();
    expect(failedResults).toEqual(["a"]);
    expect(failed.confirmedProjectId()).toBe("a");

    const quick = new ConversationPinQueue();
    quick.reset("c1", null);
    const quickSent: string[] = [];
    quick.pin("c1", "x", async () => {
      quickSent.push("x");
      return "x";
    }, () => {});
    quick.pin("c1", "y", async () => {
      quickSent.push("y");
      return "y";
    }, () => {});
    await quick.settled();
    expect(quickSent).toEqual(["y"]);
    expect(quick.confirmedProjectId()).toBe("y");

    const switched = new ConversationPinQueue();
    switched.reset("c1", "a");
    let releaseSwitch: () => void = () => {};
    const switchGate = new Promise<void>((resolve) => {
      releaseSwitch = resolve;
    });
    const switchResults: string[] = [];
    let switchStarted = false;
    switched.pin("c1", "x", async () => {
      switchStarted = true;
      await switchGate;
      return "x";
    }, () => {
      switchResults.push("settled");
    });
    await flushUntil(() => switchStarted);
    switched.reset("c2", "b");
    releaseSwitch();
    await switched.settled();
    switched.pin("c1", "z", async () => "z", () => {
      switchResults.push("stale");
    });
    await switched.settled();
    expect(switchResults).toEqual([]);
    expect(switched.confirmedProjectId()).toBe("b");

    const queued = new ConversationPinQueue();
    queued.reset("c1", "a");
    const queuedSent: string[] = [];
    const queuedResults: string[] = [];
    queued.pin("c1", "x", async () => {
      queuedSent.push("x");
      return "x";
    }, (result) => {
      queuedResults.push(`${result.ok ? "ok" : "err"}:${result.projectId ?? ""}`);
    });
    queued.reset("c2", "b");
    await queued.settled();
    expect(queuedSent).toEqual(["x"]);
    expect(queuedResults).toEqual([]);
    expect(queued.confirmedProjectId()).toBe("b");
  });
});
