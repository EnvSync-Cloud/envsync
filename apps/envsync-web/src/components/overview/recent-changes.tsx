import { Link, useNavigate } from "@tanstack/react-router";
import { use } from "react";

import { Button } from "@/components/ui/button";
import { Avatar, Time } from "@/components/ui/marks";
import { Empty, Section } from "@/components/ui/states";
import type { RecentChange } from "@/data/overview.functions";
import type { Colleague } from "@/data/projects.functions";
import { countKeys, type KeyKind } from "@/lib/keys";
import { projectPath } from "@/lib/nav";
import { useAccess, useProject } from "@/lib/use-shell";

type RecentChangesProps = {
  changes: Promise<RecentChange[]>;
  people: Colleague[];
  /** Nobody has added a key yet. */
  empty: boolean;
  /** Where a first key goes. */
  main: KeyKind;
};

export function RecentChanges({ changes, people, empty, main }: RecentChangesProps) {
  const project = useProject();
  const can = useAccess();
  const navigate = useNavigate();
  const recent = use(changes).slice(0, 6);
  if (!recent.length && empty) return <GetStarted main={main} />;
  return (
    <Section
      title="Recent changes"
      actions={
        recent.length > 0 &&
        can.recovery && (
          <Button look="ghost" onClick={() => navigate({ to: projectPath(project.id, "recovery") })}>
            See all
          </Button>
        )
      }
    >
      {recent.length ? (
        <div className="lines">
          {recent.map((change) => {
            const { id, envId, kind, message, at } = change;
            const by = people.find((person) => person.id === change.by);
            const line = (
              <>
                <Avatar name={by?.name} picture={by?.picture} size="small" />
                <span className="grow">
                  <span className="cut" title={message}>
                    {message}
                  </span>
                  <small className="cut">
                    {project.environments.find((env) => env.id === envId)?.name}, {countKeys(change.changes, kind)}
                  </small>
                </span>
                <small>
                  <Time at={at} />
                </small>
              </>
            );
            return can.recovery ? (
              <Link
                key={id}
                className="line"
                to={projectPath(project.id, "recovery") as string}
                search={{ env: envId, kind, snapshot: id } as never}
              >
                {line}
              </Link>
            ) : (
              <div key={id} className="line">
                {line}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="nothing">No history to show.</p>
      )}
    </Section>
  );
}

function GetStarted({ main }: { main: KeyKind }) {
  const project = useProject();
  const can = useAccess();
  const navigate = useNavigate();
  const open = (search: object) =>
    void navigate({ to: projectPath(project.id, main), search: search as never });
  return (
    <Section title="Get started">
      <div className="card">
        <Empty
          sketch="keys"
          title="Add your first key"
          action={
            can.edit && (
              <>
                <Button look="main" icon="Plus" onClick={() => open({ create: true })}>
                  {main === "secrets" ? "Add secret" : "Add variable"}
                </Button>
                <Button icon="Import" onClick={() => open({ import: true })}>
                  Import a .env file
                </Button>
              </>
            )
          }
        >
          Type one in, or paste the .env file you already have. Every change after that shows up here.
        </Empty>
      </div>
    </Section>
  );
}
