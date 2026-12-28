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
  AI_USAGE_PATH,
  AI_USAGE_RECORDS_PATH,
  agentPostDenial,
  conversationIdForGateway,
  orgGatewayFromApi,
  pickOpenConversationId,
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
      estimated_cost: "0.000000",
      created_at: "2026-12-28T00:00:00.000Z",
      provider_key: secret,
      token: secret,
    });
    expect(record?.id).toBe("u-1");
    expect(record?.model).toBe("gpt-4o-mini");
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
    });
    expect(gateway).toEqual({
      id: "gw-1",
      name: "OpenAI",
      provider: "openai",
      allowed_models: ["gpt-4o-mini", "gpt-4o"],
      daily_spend_cap: "25.000000",
      key_hint: "only",
    });
    expect(JSON.stringify(gateway).includes(secret)).toBe(false);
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
});
