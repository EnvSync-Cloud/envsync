import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { askThread, type Line, startThread, type Talker } from "@/data/threads.functions";
import { makerName } from "@/lib/ai-providers";
import { readAnswer, type ToolUse, withTool } from "@/lib/answer-stream";
import { AppError, messageOf } from "@/lib/app-error";
import { confirmIdentity } from "@/lib/signals";

/** What was just sent, and the answer so far. The page has it before the API lists it. */
type Live = {
  thread: string | null;
  /** The id a new thread just got, while the page still opens it. */
  made?: string;
  /** How many messages the thread had before this one. */
  after: number;
  text: string;
  reply: string;
  tools: ToolUse[];
  cut: boolean;
};
type Message = {
  text: string;
  thread: string | null;
  after: number;
  talker: Talker;
  model: string;
  project: string | null;
};
/** Why the last message got no answer. `final` means sending it again can't help. */
export type Trouble = { gateway: string; words: string; final: boolean };

const TITLE = 48;
const titleOf = (text: string) => (text.length > TITLE ? `${text.slice(0, TITLE - 2)}…` : text);

function troubleOf(code: string, { id, name, maker }: Talker, reason: string): Trouble {
  const known: Record<string, string> = {
    invalid_key: `${makerName(maker)} refused the key of ${name}. Your thread is safe.`,
    daily_spend_cap_exceeded: `${name} has reached its limit for today. Start a new thread with another provider, or raise it.`,
    rate_limited: `${makerName(maker)} has too many calls right now. Wait a moment, then send it again.`,
    stream_failed: `${name} didn't answer. Send it again in a moment.`,
    incomplete: "The answer broke off. Send your question again.",
  };
  const final = code === "invalid_key" || code === "daily_spend_cap_exceeded";
  return { gateway: id, words: known[code] ?? reason, final };
}

export function useAnswer(onStart: (thread: string) => Promise<void>) {
  const router = useRouter();
  const [live, setLive] = useState<Live | null>(null);
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const request = useRef<AbortController>(null);

  /** Resolves to false when nothing answered, so the words can go back into the box. */
  const send = async ({ text, thread, after, talker, model, project }: Message) => {
    const { signal } = (request.current = new AbortController());
    const change = (next: (now: Live) => Partial<Live>) => setLive((now) => now && { ...now, ...next(now) });
    let answering = false;
    setBusy(true);
    setTrouble(null);
    setLive({ thread, after, text, reply: "", tools: [], cut: false });
    try {
      let id = thread;
      if (!id) {
        const made = await startThread({ data: { title: titleOf(text), gateway: talker.id, project } });
        id = made;
        change(() => ({ made }));
        void onStart(made).then(() => change(() => ({ thread: made })));
      }
      const answer = await askThread({ data: { id, text, model }, signal });
      answering = true;
      let answered = true;
      for await (const event of readAnswer(answer.body!)) {
        if (event.event === "token") change(({ reply }) => ({ reply: reply + event.text }));
        else if (event.event === "tool") change(({ tools }) => ({ tools: withTool(tools, event.tool) }));
        else if (event.event === "failed") {
          change(() => ({ cut: true }));
          setTrouble(troubleOf(event.code, talker, messageOf(null)));
          answered = event.code !== "rate_limited" && event.code !== "stream_failed";
        }
      }
      return answered;
    } catch (error) {
      change(() => ({ cut: true }));
      if (signal.aborted) return true;
      if (answering) {
        setTrouble(troubleOf("incomplete", talker, messageOf(error)));
        return true;
      }
      setLive(null);
      const code = error instanceof AppError ? error.code : "";
      if (code === "STEP_UP_REQUIRED") confirmIdentity.send();
      else setTrouble(troubleOf(code, talker, messageOf(error)));
      return false;
    } finally {
      setBusy(false);
      // The API saves a stopped answer just after the request closes.
      if (signal.aborted) await new Promise((done) => setTimeout(done, 600));
      await router.invalidate();
    }
  };

  const isHere = (thread: string | null) => !!live && (live.thread === thread || live.made === thread);

  /** The open thread's messages, with the one being answered at the end. */
  const linesOf = (thread: string | null, saved: Line[]): Line[] => {
    if (!live || !isHere(thread) || (!busy && saved.length >= live.after + 2)) return saved;
    const { text, reply, tools, cut } = live;
    const lines = [...saved.slice(0, live.after), { id: "mine", mine: true, text, tools: [], cut: false }];
    return reply || tools.length ? [...lines, { id: "reply", mine: false, text: reply, tools, cut }] : lines;
  };

  return {
    send,
    stop: () => request.current?.abort(),
    linesOf,
    busy,
    /** Whether this thread is the one being answered, and nothing of the answer is here yet. */
    waits: (thread: string | null) => busy && isHere(thread) && !live?.reply,
    trouble,
    clearTrouble: () => setTrouble(null),
  };
}
