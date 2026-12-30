import { useEffect, useRef, useState } from "react";

import { useDashboard } from "@/components/dashboard/dashboard-context";
import { DashIcon } from "@/components/dashboard/icons";
import { Btn } from "@/components/dashboard/parts/buttons";
import { Line, Lines, Next, Section } from "@/components/dashboard/parts/layout";
import { CARD, CODE } from "@/components/dashboard/parts/styles";
import { AGENT_ASKS, type AgentAsk, REFERENCES } from "@/content/dashboard";

/** What an ask turns into once the answer is yes: a stand-in the agent can run with. */
const referenceOf = ({ secret, where }: AgentAsk) =>
  secret && where ? [{ name: secret, where, reference: "New" }] : [];

function Ask({ ask, first, onAnswer }: { ask: AgentAsk; first: boolean; onAnswer: () => void }) {
  const { setStatus, toast } = useDashboard();
  const { id, who, secret, facts } = ask;
  const answer = (yes: boolean) => {
    setStatus(id, yes ? "approved" : "rejected");
    toast({
      title: secret
        ? `${who} ${yes ? "can use" : "won’t get"} ${secret}`
        : `${who}’s agent ${yes ? "can start" : "is stopped"}`,
      done: yes,
    });
    onAnswer();
  };

  return (
    <article aria-labelledby={`ask-${id}`} className={`${CARD} grid gap-3 p-4`}>
      <header className="flex items-start gap-3">
        <DashIcon name="agent" className="mt-0.5 size-4 text-dash-soft" />
        <div className="min-w-0 flex-1">
          <h5 id={`ask-${id}`} className="font-medium wrap-anywhere">
            {secret ? (
              <>
                {who} asks for <code className={CODE}>{secret}</code>
              </>
            ) : (
              `${who} wants to start an agent`
            )}
          </h5>
          <p className="mt-0.5 text-dash-soft">{ask.why}</p>
        </div>
      </header>
      <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-4 gap-y-1">
        {facts.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-dash-soft">{name}</dt>
            <dd className="wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      <footer className="flex flex-wrap justify-end gap-2">
        <Btn aria-describedby={`ask-${id}`} onClick={() => answer(false)}>
          {secret ? "Refuse" : "Stop it"}
        </Btn>
        <Btn
          look={first ? "main" : "line"}
          aria-describedby={`ask-${id}`}
          onClick={() => answer(true)}
        >
          {secret ? "Let it use this" : "Let it in"}
        </Btn>
      </footer>
    </article>
  );
}

/** Everything agents ask a person for, and the stand-ins they get when the answer is yes. */
export function AgentRequests() {
  const { statuses, later } = useDashboard();
  const [answered, setAnswered] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const waiting = AGENT_ASKS.filter(({ id }) => statuses[id] === "pending");
  const given = AGENT_ASKS.filter(({ id }) => statuses[id] === "approved").flatMap(referenceOf);

  // The pressed button leaves with its card, so focus moves to what is still waiting.
  useEffect(() => {
    if (answered) list.current?.focus();
  }, [answered]);

  return (
    <div className="grid max-w-180 gap-8 px-5 pt-2 pb-8 phone:px-4">
      <Section
        title={waiting.length ? "Waiting for you" : "Nothing is waiting"}
        text={waiting.length ? undefined : "When an agent needs a yes, it shows here."}
      >
        <div
          ref={list}
          tabIndex={-1}
          role="group"
          aria-label={waiting.length ? "Waiting for you" : "Nothing is waiting"}
          className="grid gap-3 empty:hidden"
        >
          {waiting.map((ask, index) => (
            <Ask
              key={ask.id}
              ask={ask}
              first={index === 0}
              onAnswer={() => setAnswered((times) => times + 1)}
            />
          ))}
        </div>
      </Section>
      <Section
        title="Secrets agents can use"
        text="Each one is a stand-in. An agent runs with it and never sees the value."
      >
        <Lines>
          {[...given, ...REFERENCES].map(({ name, where, reference }) => (
            <Line
              key={name}
              title={name}
              small={where}
              onClick={later}
              end={
                <>
                  <code className={`${CODE} text-dash-soft phone:hidden`}>{reference}</code>
                  <Next />
                </>
              }
            />
          ))}
        </Lines>
      </Section>
    </div>
  );
}
