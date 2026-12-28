import { describe, expect, mock, test } from "bun:test";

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

import { ApiRequestError } from "@/api/base";
import {
  AI_CHAT_COMPLETIONS_PATH,
  AI_GATEWAY_ALLOWLIST_PATH,
  AI_POLICIES_PATH,
  AI_USAGE_PATH,
  AI_USAGE_RECORDS_PATH,
  agentPostDenial,
  connectProbeWarning,
  conversationIdForGateway,
  gatewayIdFromCreate,
  loadWorkspace,
  orgGatewayFromApi,
  pickOpenConversationId,
  pickRetainedConversationId,
  policyFromApi,
  readAgentSse,
  streamConversationMessage,
  usageRecordFromApi,
} from "@/api/byok-agent.api";
import type { AgentStreamEvent } from "@/pages/Agent/agent-model";

const ENDED = "The reply stream ended before it finished.";

function sseStream(chunks: string[], failAfter = false) {
  const encoder = new TextEncoder();
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (failAfter && index >= chunks.length) {
        throw new Error("reset");
      }
      const next = chunks[index];
      index += 1;
      if (next === undefined) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(next));
    },
  });
}

function frame(event: string, data: unknown) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

describe("byok agent stream client", () => {
  test("reuses a conversation only for the selected gateway", () => {
    const conversations = [
      { id: "older", gateway_id: "gw-a" },
      { id: "newer-other", gateway_id: "gw-b" },
      { id: "detached", gateway_id: null },
    ];
    expect(conversationIdForGateway(conversations, "gw-a")).toBe("older");
    expect(conversationIdForGateway(conversations, "gw-b")).toBe("newer-other");
    expect(conversationIdForGateway(conversations, "gw-missing")).toBe(null);
    expect(conversationIdForGateway([{ id: "detached", gateway_id: null }], "gw-a")).toBe(null);
    expect(pickOpenConversationId(conversations, "gw-a")).toBe("older");
    expect(pickOpenConversationId(conversations, null)).toBe("older");
    expect(pickOpenConversationId([{ id: "detached", gateway_id: null }], null)).toBe(null);
    expect(pickOpenConversationId([{ id: "detached", gateway_id: null }, { id: "bound", gateway_id: "gw-a" }], null)).toBe("bound");
    expect(pickRetainedConversationId([{ id: "detached", gateway_id: null }], null)).toBe("detached");
    expect(pickRetainedConversationId(conversations, "gw-missing")).toBe("older");
  });

  test("usage mapping keeps metadata and drops key material", () => {
    expect(AI_USAGE_PATH).toBe("/api/ai/usage");
    expect(AI_USAGE_RECORDS_PATH).toBe("/api/ai/usage/records");
    expect(AI_CHAT_COMPLETIONS_PATH).toBe("/api/ai/v1/chat/completions");
    const secret = "sk-sentinel-usage-key";
    const record = usageRecordFromApi({
      id: "u-1",
      gateway_id: "gw-1",
      identity_type: "user",
      identity_label: "Ada",
      provider: "openai",
      model: "gpt-4o-mini",
      input_tokens: 12,
      output_tokens: 4,
      status: "ok",
      decision_reason: "spend_cap_exceeded",
      estimated_cost: "0.000000",
      created_at: "2026-12-28T00:00:00.000Z",
      provider_key: secret,
      token: secret,
    });
    expect(record?.id).toBe("u-1");
    expect(record?.model).toBe("gpt-4o-mini");
    expect(record?.decision_reason).toBe("spend_cap_exceeded");
    expect(JSON.stringify(record).includes(secret)).toBe(false);
  });

  test("gateway list mapping keeps key_hint and drops key material", () => {
    const secret = "sk-sentinel-gateway-list-key";
    const gateway = orgGatewayFromApi({
      id: "gw-1",
      name: "OpenAI",
      provider: "openai",
      allowed_models: ["gpt-4o-mini", "gpt-4o"],
      daily_spend_cap: "25.000000",
      key_hint: "only",
      provider_key: secret,
      key: secret,
      prices: [{ model: "gpt-4o-mini", input_per_million: 1, output_per_million: 2 }],
    });
    expect(gateway).toEqual({
      id: "gw-1",
      name: "OpenAI",
      provider: "openai",
      allowed_models: ["gpt-4o-mini", "gpt-4o"],
      daily_spend_cap: "25.000000",
      key_hint: "only",
      prices: [{ model: "gpt-4o-mini", input_per_million: "1", output_per_million: "2" }],
      base_url: null,
      auth_group: null,
      step_up_required: false,
      app_id: null,
      is_default: false,
    });
    expect(JSON.stringify(gateway).includes(secret)).toBe(false);
    expect(AI_GATEWAY_ALLOWLIST_PATH).toBe("/api/ai/gateways/allowlist");
    const scoped = orgGatewayFromApi({
      id: "gw-2",
      name: "Scoped",
      provider: "openai",
      allowed_models: ["gpt-4o"],
      daily_spend_cap: "10",
      key_hint: "hint",
      auth_group: "manager",
      step_up_required: true,
      app_id: "app-1",
      is_default: true,
      provider_key: secret,
    });
    expect(scoped).toMatchObject({
      auth_group: "manager",
      step_up_required: true,
      app_id: "app-1",
      is_default: true,
    });
    expect(JSON.stringify(scoped).includes(secret)).toBe(false);
  });

  test("policy mapping keeps public fields and drops key material", () => {
    expect(AI_POLICIES_PATH).toBe("/api/ai/policies");
    const secret = "sk-sentinel-policy-key";
    const policy = policyFromApi({
      id: "pol-1",
      org_id: "org-1",
      gateway_id: "gw-1",
      name: "Engineering budget",
      description: "Cap spend",
      enabled: true,
      source_scope: "roles",
      source_ids: ["role-1"],
      allowed_models: ["gpt-4o-mini"],
      group_budget_limit: "40.000000",
      individual_budget_limit: 10,
      budget_reset_days: 30,
      group_token_limit: "50000",
      individual_token_limit: 5000,
      token_reset_days: 1,
      pii_redaction_enabled: true,
      pii_redaction_mode: "block",
      prompt_capture_enabled: true,
      prompt_capture_retention_days: 7,
      created_at: "2026-12-28T00:00:00.000Z",
      updated_at: "2026-12-28T00:00:00.000Z",
      provider_key: secret,
      key: secret,
      token: secret,
    });
    expect(policy).toMatchObject({
      id: "pol-1",
      gateway_id: "gw-1",
      name: "Engineering budget",
      enabled: true,
      source_scope: "roles",
      source_ids: ["role-1"],
      group_budget_limit: "40.000000",
      individual_budget_limit: "10",
      group_token_limit: 50000,
      individual_token_limit: 5000,
      pii_redaction_mode: "block",
      prompt_capture_retention_days: 7,
    });
    expect(JSON.stringify(policy).includes(secret)).toBe(false);
    expect(policyFromApi({ id: "x" })).toBeNull();
  });

  test("eof without a terminal event fails the stream", async () => {
    const events: AgentStreamEvent[] = [];
    await expect(
      readAgentSse(sseStream([frame("token", { text: "Hi" })]), (event) => events.push(event)),
    ).rejects.toThrow(ENDED);
    expect(events).toEqual([{ type: "token", text: "Hi" }]);
  });

  test("a missing body fails the stream", async () => {
    await expect(readAgentSse(null, () => undefined)).rejects.toThrow(ENDED);
  });

  test("terminal events finish the stream", async () => {
    const done = sseStream([
      frame("token", { text: "Hi" }),
      frame("done", { message: { id: "a", body: "Hi", status: "complete" } }),
    ]);
    const events: AgentStreamEvent[] = [];
    await readAgentSse(done, (event) => events.push(event));
    expect(events.map((event) => event.type)).toEqual(["token", "done"]);

    for (const event of ["invalid_key", "rate_limited", "error"] as const) {
      const seen: AgentStreamEvent[] = [];
      await readAgentSse(sseStream([frame(event, { code: event })]), (item) => seen.push(item));
      expect(seen.map((item) => item.type)).toEqual([event === "error" ? "error" : event]);
    }
  });

  test("a read error after a terminal event does not fail the stream", async () => {
    const events: AgentStreamEvent[] = [];
    await readAgentSse(
      sseStream([frame("error", { code: "incomplete" })], true),
      (event) => events.push(event),
    );
    expect(events).toEqual([{ type: "error" }]);
  });

  test("a json denial keeps the server message and authorize url", () => {
    const denied = new ApiRequestError(
      "Step-up authentication is required.",
      403,
      "STEP_UP_REQUIRED",
      {
        error: "Step-up authentication is required.",
        code: "STEP_UP_REQUIRED",
        authorize_url: "https://atrium.example/oauth/authorize?prompt=login",
      },
    );
    expect(agentPostDenial(denied)).toEqual({
      message: "Step-up authentication is required.",
      authorizeUrl: "https://atrium.example/oauth/authorize?prompt=login",
    });
    expect(agentPostDenial(new Error("The reply stream ended before it finished."))).toBe(null);
    expect(
      agentPostDenial(
        new ApiRequestError("The daily spend cap has been reached.", 403, "daily_spend_cap_exceeded", {
          error: "The daily spend cap has been reached.",
          code: "daily_spend_cap_exceeded",
        }),
      )?.message,
    ).toBe("The daily spend cap has been reached.");
    expect(
      agentPostDenial(
        new ApiRequestError("Your auth group may not use this gateway.", 403, "ai_gateway_forbidden", {
          error: "Your auth group may not use this gateway.",
          code: "ai_gateway_forbidden",
        }),
      )?.authorizeUrl,
    ).toBe(null);
  });

  test("streamConversationMessage forwards an abort signal", async () => {
    const controller = new AbortController();
    const original = globalThis.fetch;
    let seen: AbortSignal | null = null;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen = init?.signal ?? null;
      return new Response(
        JSON.stringify({
          error: "The daily spend cap has been reached.",
          code: "daily_spend_cap_exceeded",
        }),
        { status: 403, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    try {
      await expect(
        streamConversationMessage("conversation-1", "hello", () => undefined, controller.signal),
      ).rejects.toBeInstanceOf(ApiRequestError);
      expect(seen).toBe(controller.signal);
    } finally {
      globalThis.fetch = original;
    }
  });

  test("streamConversationMessage sends the selected model", async () => {
    const original = globalThis.fetch;
    let posted: string | null = null;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      posted = typeof init?.body === "string" ? init.body : null;
      return new Response(
        `event: done\ndata: ${JSON.stringify({ message: { id: "a", body: "Hi", status: "complete" } })}\n\n`,
        { status: 200, headers: { "content-type": "text/event-stream" } },
      );
    }) as typeof fetch;
    try {
      await streamConversationMessage("conversation-1", "hello", () => undefined, undefined, "gpt-4o");
      expect(JSON.parse(posted ?? "{}")).toEqual({ body: "hello", model: "gpt-4o" });
    } finally {
      globalThis.fetch = original;
    }
  });

  test("loadWorkspace lists retained threads after a non-permission probe failure", async () => {
    const original = globalThis.fetch;
    const paths: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      const path = new URL(url, "http://localhost:4000").pathname;
      paths.push(path);
      if (path === "/api/ai/agent/probe") {
        return new Response(JSON.stringify({ code: "no_key", can_manage: true, gateways: [], projects: [] }), {
          status: 409,
          headers: { "content-type": "application/json" },
        });
      }
      if (path === "/api/ai/agent/conversations") {
        return new Response(JSON.stringify({
          conversations: [
            { id: "kept", title: "Kept thread", gateway_id: null, project_id: null, updated_at: null },
          ],
        }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (path === "/api/ai/agent/conversations/kept") {
        return new Response(JSON.stringify({
          conversation: { id: "kept", gateway_id: null, project_id: null, title: "Kept thread" },
          messages: [{ id: "m-1", role: "user", body: "Remember this", status: "complete" }],
        }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ error: "missing" }), { status: 404 });
    }) as typeof fetch;
    try {
      const model = await loadWorkspace();
      expect(model.state).toBe("no-key");
      expect(model.probeOk).toBe(false);
      expect(model.conversations).toEqual([{ id: "kept", title: "Kept thread", gateway_id: null }]);
      expect(model.conversationId).toBe("kept");
      expect(model.messages[0]?.content).toBe("Remember this");
      expect(paths).toContain("/api/ai/agent/conversations");
    } finally {
      globalThis.fetch = original;
    }
  });

  test("loadWorkspace does not list threads after a permission failure", async () => {
    const original = globalThis.fetch;
    const paths: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const path = new URL(String(input), "http://localhost:4000").pathname;
      paths.push(path);
      if (path === "/api/ai/agent/probe") {
        return new Response(JSON.stringify({ code: "ai_agent_forbidden" }), {
          status: 403,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ conversations: [{ id: "secret" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    try {
      const model = await loadWorkspace();
      expect(model.state).toBe("permission");
      expect(model.conversations).toEqual([]);
      expect(paths).toEqual(["/api/ai/agent/probe"]);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("connect probe helpers", () => {
  test("reads the created gateway id", () => {
    expect(gatewayIdFromCreate({ gateway: { id: "gw-1" } })).toBe("gw-1");
    expect(gatewayIdFromCreate({ id: "gw-2" })).toBe("gw-2");
    expect(gatewayIdFromCreate({})).toBe(null);
    expect(gatewayIdFromCreate(null)).toBe(null);
  });

  test("surfaces a probe failure after connect without treating permission as a connect error", () => {
    expect(connectProbeWarning({ probeOk: true, state: "empty" })).toBe(null);
    expect(connectProbeWarning({ probeOk: false, state: "permission" })).toBe(null);
    expect(connectProbeWarning({ probeOk: false, state: "invalid-key" })).toContain("rejected this key");
    expect(connectProbeWarning({ probeOk: false, state: "error-with-retry" })).toContain("OpenAI-compatible");
  });
});
