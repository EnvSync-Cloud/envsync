import { describe, expect, test } from "bun:test";

import { type AnswerEvent, readAnswer, type ToolUse, withTool } from "./answer-stream";

// The same line the API builds in `encodeSse`, byok_agent.controller.ts.
const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

const TOOL: ToolUse = { id: "call_1", name: "list_projects", status: "running", code: null, project: null, projects: null };
const FOUND: ToolUse = {
  ...TOOL,
  status: "complete",
  projects: [{ id: "p1", name: "Café shop", environments: ["Development"] }],
};

async function read(text: string, size: number) {
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.slice(at, at + size));
      controller.close();
    },
  });
  const events: AnswerEvent[] = [];
  for await (const event of readAnswer(body)) events.push(event);
  return events;
}

describe("readAnswer", () => {
  const whole =
    frame("tool", { tool: TOOL }) +
    frame("tool", { tool: FOUND }) +
    frame("token", { text: "There is one:\n\n" }) +
    frame("token", { text: "Café 🙂" }) +
    frame("done", { message: { id: "m1" } });

  test.each([1, 3, 7, 10_000])("reads the same answer in pieces of %d bytes", async (size) => {
    expect(await read(whole, size)).toEqual([
      { event: "tool", tool: TOOL },
      { event: "tool", tool: FOUND },
      { event: "token", text: "There is one:\n\n" },
      { event: "token", text: "Café 🙂" },
      { event: "done" },
    ]);
  });

  test("names each failure", async () => {
    expect(await read(frame("invalid_key", { code: "invalid_key" }), 9)).toEqual([{ event: "failed", code: "invalid_key" }]);
    expect(await read(frame("rate_limited", { code: "rate_limited" }), 9)).toEqual([{ event: "failed", code: "rate_limited" }]);
    expect(await read(frame("error", { code: "stream_failed" }), 9)).toEqual([{ event: "failed", code: "stream_failed" }]);
  });

  test("a stream that breaks off is a failure", async () => {
    expect(await read(`${frame("token", { text: "Half" })}event: token\nda`, 5)).toEqual([
      { event: "token", text: "Half" },
      { event: "failed", code: "incomplete" },
    ]);
  });
});

test("withTool replaces the running card with its result", () => {
  expect(withTool(withTool([], TOOL), FOUND)).toEqual([FOUND]);
});
