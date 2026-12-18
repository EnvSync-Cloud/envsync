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

import { conversationIdForGateway, readAgentSse } from "@/api/byok-agent.api";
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
});
