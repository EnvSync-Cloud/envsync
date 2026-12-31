import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { choiceOf, MessageBox } from "@/components/threads/message-box";
import { Messages } from "@/components/threads/messages";
import { ThreadList } from "@/components/threads/thread-list";
import { useAnswer } from "@/components/threads/use-answer";
import { Button, IconButton } from "@/components/ui/button";
import { useAsk } from "@/components/ui/dialog";
import { Page } from "@/components/ui/page";
import { Empty, Note } from "@/components/ui/states";
import { deleteThread, loadThreads, setThreadProject, type Thread } from "@/data/threads.functions";
import { accessOf } from "@/lib/access";
import { texts } from "@/lib/search";
import { useNarrow } from "@/lib/use-narrow";
import { useAccess, useAct, useShell } from "@/lib/use-shell";

/** In place of an id in the address, for a thread nobody has written in yet. */
const NEW = "new";
/** Confirming who you are leaves the page, and would lose what was typed. */
const DRAFT = "envsync-thread-draft";

const readTexts = texts("thread");

export const Route = createFileRoute("/_app/threads")({
  staticData: { title: "Threads" },
  validateSearch: (search: Record<string, unknown>) => readTexts(search),
  loaderDeps: ({ search: { thread } }) => ({ thread }),
  loader: async ({ parentMatchPromise, deps }) => {
    const shell = (await parentMatchPromise).loaderData!;
    const can = accessOf(shell);
    const allowed = (can.admin || shell.role.name === "Manager") && can.has("agent_chat");
    return allowed ? loadThreads({ data: deps.thread }) : null;
  },
  component: Threads,
});

function Threads() {
  const data = Route.useLoaderData();
  const { thread: asked } = Route.useSearch();
  const { projects } = useShell();
  const can = useAccess();
  const act = useAct();
  const narrow = useNarrow();
  const navigate = useNavigate();
  const [ask, question] = useAsk();
  const [text, setText] = useState("");
  const [picked, setPicked] = useState("");
  const [project, setProject] = useState<string | null>(projects[0]?.id ?? null);
  const field = useRef<HTMLTextAreaElement>(null);
  const open = (thread?: string) => navigate({ to: "/threads", search: { thread } });
  const answer = useAnswer((id) => navigate({ to: "/threads", search: { thread: id }, replace: true }));
  useEffect(() => {
    setText(sessionStorage.getItem(DRAFT) ?? "");
    sessionStorage.removeItem(DRAFT);
  }, []);

  if (!data) {
    const planned = can.has("agent_chat");
    return (
      <Page
        title="Threads"
        allowed={false}
        needs={planned ? "Threads are for Org Admins and Managers." : "Threads aren't part of your plan."}
      />
    );
  }

  const { threads, talkers, lines: saved } = data;
  if (!talkers.length && !threads.length) return <Unconnected />;

  const current = threads.find(({ id }) => id === (asked ?? threads[0]?.id)) ?? null;
  const id = current?.id ?? null;
  // A thread stays with the provider it was started with.
  const choices = current ? talkers.filter((one) => one.id === current.gateway) : talkers;
  const known = choices.flatMap((talker) => talker.models.map((model) => ({ talker, model })));
  const choice = known.find((one) => choiceOf(one.talker, one.model) === picked) ?? known[0];
  const trouble = answer.trouble?.gateway === choice?.talker.id ? answer.trouble : null;
  const lines = answer.linesOf(id, saved);

  const send = async (words = text) => {
    const message = words.trim();
    if (!message || !choice || answer.busy || trouble?.final) return;
    setText("");
    sessionStorage.removeItem(DRAFT);
    const about = current ? current.project : project;
    const sent = await answer.send({ ...choice, text: message, thread: id, after: lines.length, project: about });
    if (!sent) {
      setText(message);
      sessionStorage.setItem(DRAFT, message);
    }
    if (!matchMedia("(pointer: coarse)").matches) field.current?.focus();
  };
  const startNew = async () => {
    await open(NEW);
    field.current?.focus();
  };
  const remove = (thread: Thread) =>
    ask({
      title: "Delete this thread?",
      body: "The messages go for good.",
      action: "Delete thread",
      run: async () => {
        if ((await act(() => deleteThread({ data: thread.id }))) === false) return false;
        if (thread.id === id) await open();
      },
    });
  const lookAt = (next: string | null) =>
    current ? void act(() => setThreadProject({ data: { id: current.id, project: next } })) : setProject(next);

  const title = current?.title ?? "New thread";
  const fix = can.admin && <Button onClick={() => navigate({ to: "/ai-providers" })}>Fix it</Button>;
  return (
    <Page
      title="Threads"
      fill
      actions={
        <>
          {can.admin && (
            <Button icon="Forward" onClick={() => navigate({ to: "/ai-providers" })}>
              AI Providers
            </Button>
          )}
          {talkers.length > 0 && (
            <Button look="main" icon="Plus" onClick={startNew}>
              New thread
            </Button>
          )}
        </>
      }
    >
      <div className="talk">
        {(!narrow || !asked) && <ThreadList threads={threads} current={narrow ? null : id} onOpen={open} onDelete={remove} />}
        {(!narrow || asked) && (
          <section className="talk-main" aria-label={title}>
            {narrow && (
              <div className="talk-back">
                <IconButton icon="Back" label="All threads" onClick={() => open()} />
                <span className="cut">{title}</span>
              </div>
            )}
            <Messages
              lines={current || lines.length ? lines : null}
              waits={answer.waits(id)}
              project={current ? current.project : project}
              onIdea={send}
            />
            {(trouble || !choice) && (
              <div className="talk-stuck">
                <Note icon="Warn" tone="warn" action={(!trouble || trouble.final) && fix}>
                  {trouble?.words ?? "The AI provider of this thread is gone. Start a new thread to go on."}
                </Note>
              </div>
            )}
            <MessageBox
              field={field}
              text={text}
              onText={setText}
              onSend={send}
              onStop={answer.stop}
              busy={answer.busy}
              blocked={!choice || !!trouble?.final}
              project={current ? current.project : project}
              onProject={lookAt}
              talkers={choices}
              model={choice ? choiceOf(choice.talker, choice.model) : ""}
              onModel={(next) => {
                setPicked(next);
                answer.clearTrouble();
              }}
            />
          </section>
        )}
      </div>
      {question}
    </Page>
  );
}

function Unconnected() {
  const can = useAccess();
  const navigate = useNavigate();
  return (
    <Page title="Threads" fill>
      <Empty
        sketch="requests"
        title="Connect an AI provider to start"
        action={
          can.admin && (
            <Button
              look="main"
              icon="Integration"
              onClick={() => navigate({ to: "/ai-providers", search: { create: true } })}
            >
              Connect AI provider
            </Button>
          )
        }
      >
        {can.admin
          ? "Add your model key once in AI Providers. A thread can look up your projects and environments, and it never changes anything."
          : "Ask an Org Admin to connect a model."}
      </Empty>
    </Page>
  );
}
