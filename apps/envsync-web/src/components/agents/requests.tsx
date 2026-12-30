import { Suspense, use, useState } from "react";

import { PlaceName } from "@/components/brand/place-name";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/check";
import { useAsk } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { QuickForm, required } from "@/components/ui/quick-form";
import { Column, Facts, Section, Skeleton } from "@/components/ui/states";
import type { AgentsPage, SecretAsk } from "@/data/agents.functions";
import { answerAsk, type Reference, setAsksAlways } from "@/data/token-vault.functions";
import { useLast } from "@/lib/use-last";
import { useAct, useShell } from "@/lib/use-shell";

import { NewReference } from "./references";
import { useRunning } from "./use-running";
import { VaultOff } from "./vault-off";

type Props = {
  page: AgentsPage;
  references: Promise<Reference[]>;
  open: string | undefined;
  onOpen: (id: string | undefined) => void;
};

export function Requests({ page, references, open, onOpen }: Props) {
  const { groups, asks, running, vault } = page;
  const act = useAct();
  const { projects } = useShell();
  const [ask, question] = useAsk();
  const { allow, stop } = useRunning(ask);
  const [adding, setAdding] = useState(false);
  const [typing, setTyping] = useState<SecretAsk | null>(null);

  const starting = running.filter((one) => one.waiting);
  const asking = asks.filter((one) => !one.given);
  const waiting = starting.length + asking.length;
  const give = ({ id, key }: SecretAsk) =>
    act(() => answerAsk({ data: { id } }), { done: `The agent can use ${key} now` });

  return (
    <>
      <Column>
        <Section
          title={waiting ? "Waiting for you" : "Nothing is waiting"}
          note={waiting ? undefined : "When an agent needs a yes, it shows here and in the menu."}
        >
          {starting.map((one, index) => {
            const group = groups.find(({ name }) => name === one.group);
            return (
              <article className="card secret-ask" key={one.id} aria-label={`${one.who} started an agent`}>
                <header>
                  <span className="key-disc">
                    <Icon name="Agent" />
                  </span>
                  <div>
                    <h3>{one.who} wants to start an agent</h3>
                    <p>It gets nothing until you let it in.</p>
                  </div>
                </header>
                <Facts
                  facts={[
                    ["Group", group?.name ?? "A deleted group"],
                    ["Can reach", group?.connectors.map(({ name }) => name).join(", ") || "Nothing yet"],
                    ["Computer", <code>{one.computer}</code>],
                  ]}
                />
                <footer>
                  <Button aria-label={`Stop it, ${one.who}'s agent`} onClick={() => stop(one)}>
                    Stop it
                  </Button>
                  {group && (
                    <Button
                      look={index ? "line" : "main"}
                      aria-label={`Let it in, ${one.who}'s agent`}
                      onClick={() => allow(one, group)}
                    >
                      Let it in
                    </Button>
                  )}
                </footer>
              </article>
            );
          })}
          {asking.map((one, index) => (
            <article className="card secret-ask" key={one.id} aria-label={`An agent asks for ${one.key}`}>
              <header>
                <span className="key-disc">
                  <Icon name="Agent" />
                </span>
                <div>
                  <h3>
                    An agent asks for <code>{one.key}</code>
                  </h3>
                </div>
              </header>
              <Facts
                facts={[
                  ["Where", one.env ? <PlaceName project={one.project} env={one.env} both /> : "It didn't say"],
                  ["Value", one.saved ? "Already saved there" : "Nobody has saved it yet"],
                ]}
              />
              <footer>
                {one.saved && (
                  <Button aria-label={`Give it another value, ${one.key}`} onClick={() => setTyping(one)}>
                    Give it another value
                  </Button>
                )}
                <Button
                  look={index || starting.length ? "line" : "main"}
                  aria-label={one.saved ? `Let it use this, ${one.key}` : `Add the value, ${one.key}`}
                  onClick={() => (one.saved ? give(one) : setTyping(one))}
                >
                  {one.saved ? "Let it use this" : "Add the value"}
                </Button>
              </footer>
            </article>
          ))}
        </Section>
        {vault.on ? (
          <>
            <Section
              title="Secrets agents can use"
              note="Each one is a stand-in. An agent runs with it and never sees the value."
              actions={
                projects.length > 0 && (
                  <Button icon="Plus" onClick={() => setAdding(true)}>
                    New reference
                  </Button>
                )
              }
            >
              <Suspense fallback={<Skeleton rows={3} />}>
                <References references={references} open={open} onOpen={onOpen} />
              </Suspense>
            </Section>
            <WhenToAsk always={vault.asksAlways} />
          </>
        ) : (
          <VaultOff />
        )}
      </Column>
      <TypeValue ask={typing} onClose={() => setTyping(null)} />
      <NewReference open={adding} onClose={() => setAdding(false)} />
      {question}
    </>
  );
}

function References({ references, open, onOpen }: Pick<Props, "references" | "open" | "onOpen">) {
  const list = use(references);
  if (!list.length) return <p className="dim">None yet. Make one for each value an agent may run with.</p>;
  return (
    <div className="lines">
      {list.map(({ id, key, project, env }) => (
        <button
          type="button"
          className="line"
          key={id}
          aria-pressed={open === id}
          onClick={() => onOpen(open === id ? undefined : id)}
        >
          <span className="grow">
            <span title={key}>{key}</span>
            <small>
              <PlaceName project={project} env={env} both />
            </small>
          </span>
          <code className="dim wide-only">{id.slice(0, 8)}</code>
          <Icon name="Next" />
        </button>
      ))}
    </div>
  );
}

function WhenToAsk({ always }: { always: boolean }) {
  const act = useAct();
  return (
    <Section title="When agents have to ask">
      <div className="lines">
        <div className="line-choice">
          <Choice
            as="switch"
            checked={always}
            onChange={(next) =>
              act(() => setAsksAlways({ data: next }), {
                done: next ? "Every request waits for a person now" : "Open environments don't wait now",
              })
            }
            label="Ask me about every environment"
            hint={
              always
                ? "On now: every request waits here for a yes."
                : "Off now: an agent gets a saved secret right away if the environment isn't protected."
            }
          />
        </div>
        <div>
          <Icon name="Lock" />
          <span className="grow">
            <span>Protected environments always ask</span>
            <small>This can't be turned off.</small>
          </span>
        </div>
      </div>
    </Section>
  );
}

function TypeValue({ ask, onClose }: { ask: SecretAsk | null; onClose: () => void }) {
  const act = useAct();
  const last = useLast(ask);
  return (
    <QuickForm
      open={ask !== null}
      onClose={onClose}
      title={last?.saved ? `Another value for ${last.key}` : `Add ${last?.key}`}
      note="The agent can use it, but never sees what you type here."
      submit="Save and let it use this"
      start={() => ({ value: "" })}
      fields={[
        {
          id: "value",
          label: "Value",
          as: "secret",
          hint: "It is for this request only. Nothing in the environment changes.",
          check: required("value", "Type or paste the value."),
        },
      ]}
      onSave={async ({ value }) =>
        !!ask &&
        (await act(() => answerAsk({ data: { id: ask.id, value } }), {
          done: `The agent can use ${ask.key} now`,
        })) !== false
      }
    />
  );
}
