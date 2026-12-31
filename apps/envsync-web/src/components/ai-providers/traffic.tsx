import { useState } from "react";

import { ServiceMark } from "@/components/brand/service-mark";
import { Icon, type IconName } from "@/components/ui/icon";
import { Empty } from "@/components/ui/states";
import type { ProvidersPage, Scope } from "@/data/ai-providers.functions";
import { makerName } from "@/lib/ai-providers";
import { count } from "@/lib/format";

/** One box. `reaches` holds the providers a call can get to through it. */
type Stop = { id: string; name: string; note: string; icon: IconName; maker?: string; reaches: string[] };
type Route = { from: Stop; to: Stop; y1: number; y2: number };

const ROW = 76;

export function Traffic({ page }: { page: ProvidersPage }) {
  const { providers, agents, people } = page;
  const [chosen, setChosen] = useState<string | null>(null);
  if (!providers.length) {
    return (
      <Empty sketch="history" title="Nothing to show yet">
        Connect a provider to see how calls travel from people and agents to it.
      </Empty>
    );
  }

  const every = providers.map(({ id }) => id);
  const policies = page.policies.filter(({ on }) => on);
  const free = every.filter((id) => !policies.some(({ provider }) => provider === id));
  const reachOf = (scope: Scope) =>
    every.filter(
      (id) => free.includes(id) || policies.some((one) => one.provider === id && ["all", scope].includes(one.scope)),
    );

  const callers: Stop[] = [
    { id: "people", name: "People", note: `${count(people, "person", "people")}, with the CLI`, icon: "Human sponsor", reaches: every },
    { id: "agents", name: "Agents", note: count(agents.length, "agent"), icon: "Agent", reaches: reachOf("agents") },
    { id: "code", name: "Your code", note: "API keys and tokens", icon: "CLI", reaches: every },
  ];
  const checks: Stop[] = policies.map(({ id, name, scope, ids, provider }) => ({
    id,
    name,
    note: scope === "all" ? "Everyone" : count(ids.length, scope === "roles" ? "role" : "agent"),
    icon: "Policy",
    reaches: [provider],
  }));
  if (free.length) {
    checks.push({ id: "none", name: "No policy", note: "Only the provider's own limit", icon: "Aside", reaches: free });
  }
  const answers: Stop[] = providers.map(({ id, name, maker, refused, isDefault }) => ({
    id,
    name,
    note: refused ? "Key refused" : makerName(maker) + (isDefault ? ", default" : ""),
    icon: "Forward",
    maker,
    reaches: [id],
  }));

  const columns = [callers, checks, answers];
  const picked = columns.flat().find(({ id }) => id === chosen);
  const reached = picked?.reaches ?? every;
  const isLit = (stop: Stop) =>
    stop === picked ||
    (stop.reaches.some((id) => reached.includes(id)) && !columns.some((all) => picked && all.includes(stop) && all.includes(picked)));

  const height = Math.max(...columns.map((all) => all.length)) * ROW;
  const middle = (all: Stop[], index: number) => ((index + 0.5) / all.length) * height;
  const routes = (left: Stop[], right: Stop[]): Route[] =>
    left
      .flatMap((from, a) => right.map((to, b) => ({ from, to, y1: middle(left, a), y2: middle(right, b) })))
      .filter(({ from, to }) => from.reaches.some((id) => to.reaches.includes(id)));

  const column = (label: string, stops: Stop[]) => (
    <div className="traffic-col" role="group" aria-label={label}>
      <small>{label}</small>
      <div style={{ height }}>
        {stops.map((stop) => (
          <button
            type="button"
            key={stop.id}
            data-dim={!isLit(stop) || undefined}
            aria-pressed={chosen === stop.id}
            onClick={() => setChosen(chosen === stop.id ? null : stop.id)}
          >
            {stop.maker ? <ServiceMark name={makerName(stop.maker)} brand={stop.maker} /> : <Icon name={stop.icon} />}
            <span className="two">
              <span title={stop.name}>{stop.name}</span>
              <small title={stop.note}>{stop.note}</small>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
  const lines = (left: Stop[], right: Stop[]) => (
    <svg className="traffic-lines" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" style={{ height }} aria-hidden="true">
      {routes(left, right).map(({ from, to, y1, y2 }) => (
        <path
          key={from.id + to.id}
          data-dim={!(isLit(from) && isLit(to)) || undefined}
          vectorEffect="non-scaling-stroke"
          d={`M0 ${y1}C50 ${y1} 50 ${y2} 100 ${y2}`}
        />
      ))}
    </svg>
  );

  const main = providers.find(({ isDefault }) => isDefault) ?? providers[0];
  const names = providers.filter(({ id }) => reached.includes(id)).map(({ name }) => name);
  return (
    <>
      <div className="traffic">
        {column("Who calls", callers)}
        {lines(callers, checks)}
        {column("What is checked", checks)}
        {lines(checks, answers)}
        {column("Who answers", answers)}
      </div>
      <p className="dim" aria-live="polite">
        {picked ? `${picked.name}: ${names.join(", ") || "nothing"}.` : `A call that names no provider goes to ${main?.name}.`}
      </p>
    </>
  );
}
