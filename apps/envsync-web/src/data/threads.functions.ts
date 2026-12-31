import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";

import { worksInThreads } from "@/lib/ai-providers";
import type { ToolUse } from "@/lib/answer-stream";
import { AppError } from "@/lib/app-error";
import { apiFetch, apiJson, type Failure, reasonFrom } from "@/server/api.server";

const THREADS = "/api/ai/agent/conversations";
const pathOf = (id: string) => `${THREADS}/${encodeURIComponent(id)}`;
const withBody = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export type Thread = { id: string; title: string; at: string; gateway: string | null; project: string | null };
/** `cut` is an answer that stopped before its end. */
export type Line = { id: string; mine: boolean; text: string; tools: ToolUse[]; cut: boolean };
/** A provider threads can talk to. */
export type Talker = { id: string; name: string; maker: string; models: string[]; isDefault: boolean };

type RawThread = {
  id: string;
  title: string;
  updated_at: string;
  gateway_id: string | null;
  project_id: string | null;
};
type RawMessage = {
  id: string;
  role: "user" | "assistant";
  body: string;
  tool_call: ToolUse | ToolUse[] | null;
  status: "complete" | "incomplete";
};
type RawGateway = {
  id: string;
  name: string;
  provider: string;
  base_url: string | null;
  allowed_models: string[];
  is_default: boolean;
};

async function readLines(id: string): Promise<Line[]> {
  const { messages } = await apiJson<{ messages: RawMessage[] }>(pathOf(id));
  return messages.map((one) => ({
    id: one.id,
    mine: one.role === "user",
    text: one.body,
    tools: [one.tool_call ?? []].flat(),
    cut: one.status === "incomplete",
  }));
}

/** Every thread, and what was said in the open one: the newest, unless `open` names another. */
export const loadThreads = createServerFn()
  .validator((open: string | undefined) => open)
  .handler(async ({ data: open }) => {
    const [list, { gateways }] = await Promise.all([
      apiJson<{ conversations: RawThread[] }>(THREADS),
      apiJson<{ gateways: RawGateway[] }>("/api/ai/gateways"),
    ]);
    const threads = list.conversations.map(
      (one): Thread => ({
        id: one.id,
        title: one.title,
        at: one.updated_at,
        gateway: one.gateway_id,
        project: one.project_id,
      }),
    );
    const talkers = gateways
      .filter((one) => worksInThreads(one.base_url))
      .sort((a, b) => Number(b.is_default) - Number(a.is_default))
      .map(
        (one): Talker => ({
          id: one.id,
          name: one.name,
          maker: one.provider,
          models: one.allowed_models,
          isDefault: one.is_default,
        }),
      );
    const current = threads.find(({ id }) => id === (open ?? threads[0]?.id));
    return { threads, talkers, lines: current ? await readLines(current.id) : [] };
  });

export const startThread = createServerFn({ method: "POST" })
  .validator((input: { title: string; gateway: string; project: string | null }) => input)
  .handler(async ({ data: { title, gateway, project } }) => {
    const { conversation } = await apiJson<{ conversation: RawThread }>(
      THREADS,
      withBody("POST", { title, gateway_id: gateway, project_id: project }),
    );
    return conversation.id;
  });

export const setThreadProject = createServerFn({ method: "POST" })
  .validator((input: { id: string; project: string | null }) => input)
  .handler(async ({ data: { id, project } }) => {
    await apiJson(pathOf(id), withBody("PATCH", { project_id: project }));
  });

export const deleteThread = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    await apiJson(pathOf(id), { method: "DELETE" });
  });

/** Passes the answer on as it is written. Read it with `readAnswer`. */
export const askThread = createServerFn({ method: "POST" })
  .validator((input: { id: string; text: string; model: string }) => input)
  .handler(async ({ data: { id, text, model } }) => {
    const answer = await apiFetch(`${pathOf(id)}/messages`, {
      ...withBody("POST", { body: text, model }),
      // Pressing Stop closes this request, and that stops the model too.
      signal: getRequest().signal,
    });
    if (!answer.ok) {
      const failure = (await answer.json().catch(() => null)) as Failure | null;
      throw new AppError(reasonFrom(failure), answer.status, String(failure?.code ?? ""));
    }
    return new Response(answer.body, { headers: { "Content-Type": "text/event-stream" } });
  });
