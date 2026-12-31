export type ToolProject = { id: string; name: string; environments: string[] };
export type ToolUse = {
  id: string;
  name: string;
  status: "running" | "complete" | "error";
  code: string | null;
  project: ToolProject | null;
  projects: ToolProject[] | null;
};

export type AnswerEvent =
  | { event: "token"; text: string }
  | { event: "tool"; tool: ToolUse }
  | { event: "done" }
  | { event: "failed"; code: string };

/** One `event:` and `data:` pair, as the API writes them. */
function read(frame: string): AnswerEvent | null {
  const event = /^event: ?(.*)$/m.exec(frame)?.[1];
  const data = /^data: ?(.*)$/m.exec(frame)?.[1];
  if (!event || !data) return null;
  const body = JSON.parse(data) as { text?: string; tool?: ToolUse; code?: string };
  if (event === "token") return { event, text: body.text ?? "" };
  if (event === "tool" && body.tool) return { event, tool: body.tool };
  if (event === "done") return { event };
  if (event === "error" || event === "invalid_key" || event === "rate_limited") {
    return { event: "failed", code: body.code ?? event };
  }
  return null;
}

/** Reads an answer as it is written. One that breaks off ends with a failure. */
export async function* readAnswer(body: ReadableStream<Uint8Array>): AsyncGenerator<AnswerEvent, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const frames = (rest + decoder.decode(value, { stream: true })).split("\n\n");
    rest = frames.pop() ?? "";
    for (const frame of frames) {
      const found = read(frame);
      if (!found) continue;
      yield found;
      if (found.event === "done" || found.event === "failed") return;
    }
  }
  yield { event: "failed", code: "incomplete" };
}

/** A tool shows up twice: once when it starts, and again with what it found. */
export const withTool = (tools: ToolUse[], next: ToolUse) =>
  tools.some((one) => one.id === next.id)
    ? tools.map((one) => (one.id === next.id ? next : one))
    : [...tools, next];
