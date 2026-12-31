import { useNavigate } from "@tanstack/react-router";
import { Suspense, use } from "react";

import { Icon } from "@/components/ui/icon";
import { Badge, EnvMark } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import type { EnvCount, RecentChange } from "@/data/overview.functions";
import type { Colleague } from "@/data/projects.functions";
import type { Environment } from "@/data/session.functions";
import { count, timeAgo, useHydrated } from "@/lib/format";
import { type KeyKind, one } from "@/lib/keys";
import { projectPath } from "@/lib/nav";
import { useAccess, useProject } from "@/lib/use-shell";

type EnvCardProps = {
  env: Environment;
  counts: EnvCount | undefined;
  changes: Promise<RecentChange[]>;
  people: Colleague[];
  /** Opens the comparison, for the keys other environments have and this one lacks. */
  onCompare: () => void;
};

export function EnvCard({ env, counts, changes, people, onCompare }: EnvCardProps) {
  const project = useProject();
  const can = useAccess();
  const navigate = useNavigate();
  const go = (page: string, search?: object) =>
    void navigate({ to: projectPath(project.id, page), search: search as never });
  const kinds: KeyKind[] = project.secrets ? ["secrets", "variables"] : ["variables"];
  return (
    <li className="env-card">
      <header>
        <EnvMark color={env.color} closed={env.isProtected} />
        <h3 title={env.name}>{env.name}</h3>
        {env.isProtected ? <Badge tone="good">Protected</Badge> : env.isDefault && <Badge>Default</Badge>}
        <Menu
          label={`More for ${env.name}`}
          acts={[
            can.recovery && {
              label: env.isProtected ? "See history" : "Roll back",
              icon: "Rollback",
              run: () => go("recovery", { env: env.id }),
            },
            { label: "Manage environments", icon: "Environment", run: () => go("environments") },
          ]}
        />
      </header>
      <div className="env-counts">
        {kinds.map((kind) => {
          const total = counts?.[kind] ?? null;
          return (
            <button key={kind} type="button" onClick={() => go(kind, { env: env.id })}>
              {total === null ? <span>Hidden</span> : <b>{total}</b>}{" "}
              <span>{total === 1 ? one(kind) : kind}</span>
            </button>
          );
        })}
      </div>
      <footer>
        <Suspense fallback={<p className="dim">&nbsp;</p>}>
          <LastChange env={env} empty={!counts?.variables && !counts?.secrets} changes={changes} people={people} />
        </Suspense>
        {!!counts?.missing && (
          <button type="button" className="env-missing" onClick={onCompare}>
            <Icon name="Compare" />
            {count(counts.missing, "key")} missing here
          </button>
        )}
      </footer>
    </li>
  );
}

type LastChangeProps = { env: Environment; empty: boolean; changes: Promise<RecentChange[]>; people: Colleague[] };

function LastChange({ env, empty, changes, people }: LastChangeProps) {
  const local = useHydrated();
  const last = use(changes).find((change) => change.envId === env.id);
  // Without a history in the plan, an environment with keys has no last change to show.
  if (!last) return empty && <p className="dim">Nothing here yet</p>;
  return (
    <>
      <p className="cut" title={last.message}>
        {last.message}
      </p>
      <small suppressHydrationWarning>
        {people.find((person) => person.id === last.by)?.name ?? "Someone who left"}, {timeAgo(last.at, local)}
      </small>
    </>
  );
}
