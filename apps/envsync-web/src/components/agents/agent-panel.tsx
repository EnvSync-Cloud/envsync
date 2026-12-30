import { type ReactNode, Suspense, use } from "react";

import { Button, IconButton } from "@/components/ui/button";
import { Badge, Person, Time } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { Panel } from "@/components/ui/page";
import { Facts } from "@/components/ui/states";
import type { Agent, Rule, Use } from "@/data/agents.functions";
import type { Colleague } from "@/data/projects.functions";
import { count, formatClock } from "@/lib/format";

import { MAY, STATE, usePlaceWords } from "./agent-words";
import { Place } from "./place";

const LATELY = 6;

type Props = {
  agent: Agent;
  uses: Use[];
  people: Promise<Colleague[]>;
  onClose: () => void;
  onAllow: () => void;
  onTakeAway: (rule: Rule) => void;
  onNewToken: () => void;
  onRevoke: () => void;
};

export function AgentPanel({ agent, uses, people, onClose, onAllow, onTakeAway, onNewToken, onRevoke }: Props) {
  const placeWords = usePlaceWords();
  const { name, kind, keyHint, minutes, status, tokenEnds, by, rules } = agent;
  const revoked = status === "revoked";
  const facts: [string, ReactNode][] = [
    ["Type", kind === "agent" ? "Agent" : "Build machine"],
    ["Status", <Badge tone={STATE[status][0]}>{STATE[status][1]}</Badge>],
    ["Its key", <code>{keyHint}</code>],
    ["Each token lasts", count(minutes, "minute")],
  ];
  if (status === "active") {
    facts.push(["This one ends", <span suppressHydrationWarning>At {formatClock(tokenEnds)}</span>]);
  }
  facts.push(
    [
      "Added by",
      <Suspense fallback="…">
        <AddedBy people={people} id={by} />
      </Suspense>,
    ],
    ["Last used", <Time at={uses[0]?.at} />],
  );
  return (
    <Panel
      open
      onClose={onClose}
      name={name}
      title={<span className="cut">{name}</span>}
      actions={
        !revoked && (
          <Menu
            label={`More for ${name}`}
            acts={[
              { label: "Make new token", icon: "Rotate key", run: onNewToken },
              { label: "Revoke", icon: "Denied", danger: true, line: true, run: onRevoke },
            ]}
          />
        )
      }
    >
      <div className="panel-part">
        <Facts facts={facts} />
        {status === "ended" && (
          <p className="dim">Its token ran out, so it can't use anything. Make a new token to let it work again.</p>
        )}
      </div>
      <div className="panel-part">
        <div className="panel-head">
          <h3>Can use</h3>
          {!revoked && (
            <Button look="ghost" icon="Plus" onClick={onAllow}>
              Add a place
            </Button>
          )}
        </div>
        {rules.map((rule) => (
          <div className="mini-row" key={rule.id}>
            <span className="two">
              <Place project={rule.project} env={rule.env} />
              <small>
                {MAY[rule.action]}
                {rule.path !== "/" && (
                  <>
                    , only in <code>{rule.path}</code>
                  </>
                )}
              </small>
            </span>
            <IconButton
              icon="Close"
              label={`Take away ${placeWords(rule.project, rule.env)}`}
              onClick={() => onTakeAway(rule)}
            />
          </div>
        ))}
        {!rules.length && (
          <p className="dim">{revoked ? "Nothing. It was revoked." : "Nothing yet. Add the place it works in."}</p>
        )}
      </div>
      <div className="panel-part">
        <h3>Lately</h3>
        {uses.slice(0, LATELY).map(({ id, key, allowed, at }) => (
          <div className="mini-row" key={id}>
            <code className="cut">{key}</code>
            <small className={allowed ? undefined : "bad-text"}>
              {allowed ? "Allowed" : "Refused"}, <Time at={at} />
            </small>
          </div>
        ))}
        {!uses.length && <p className="dim">It hasn't asked for anything yet.</p>}
      </div>
    </Panel>
  );
}

function AddedBy({ people, id }: { people: Promise<Colleague[]>; id: string }) {
  return <Person user={use(people).find((one) => one.id === id)} />;
}
