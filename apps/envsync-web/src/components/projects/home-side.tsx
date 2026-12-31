import { Link, useNavigate } from "@tanstack/react-router";
import { Suspense, use } from "react";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Avatar, Status, Time } from "@/components/ui/marks";
import { Section } from "@/components/ui/states";
import type { Colleague, Reminder } from "@/data/projects.functions";
import { count } from "@/lib/format";
import { useAccess, useShell } from "@/lib/use-shell";

type HomeSideProps = { people: Colleague[]; reminders: Promise<Reminder[]> };

export function HomeSide({ people, reminders }: HomeSideProps) {
  const can = useAccess();
  return (
    <aside className="home-side" aria-label="What needs you">
      {can.requests && <Waiting people={people} />}
      <Suspense>
        <Reminders reminders={reminders} />
      </Suspense>
      <People people={people} />
    </aside>
  );
}

function Waiting({ people }: { people: Colleague[] }) {
  const { requests, projects } = useShell();
  const navigate = useNavigate();
  const open = requests.filter(({ status }) => status === "pending" || status === "failed");
  return (
    <Section
      title="Waiting for a decision"
      actions={
        open.length > 0 && (
          <Button look="ghost" onClick={() => navigate({ to: "/requests" })}>
            See all
          </Button>
        )
      }
    >
      {open.length ? (
        <div className="lines">
          {open.slice(0, 4).map((request) => (
            <Link key={request.id} className="line" to="/requests" search={{ request: request.id }}>
              <Status status={request.status} />
              <span className="grow">
                <span className="cut" title={request.title}>
                  {request.title}
                </span>
                <small className="cut">
                  {people.find((person) => person.id === request.by)?.name ?? "Someone who left"},{" "}
                  {projects.find((project) => project.id === request.projectId)?.name}
                </small>
              </span>
              <small>
                <Time at={request.at} />
              </small>
            </Link>
          ))}
        </div>
      ) : (
        <p className="nothing">Nothing is waiting. Changes to protected environments show up here.</p>
      )}
    </Section>
  );
}

function Reminders({ reminders }: { reminders: Promise<Reminder[]> }) {
  const list = use(reminders);
  if (!list.length) return null;
  return (
    <Section title="Worth a look">
      <div className="lines">
        {list.map(({ id, icon, text, where, to, search }) => (
          <Link key={id} className="line" to={to} search={search as never}>
            <Icon name={icon} />
            <span className="grow">
              <span>{text}</span>
              <small className="cut">{where}</small>
            </span>
            <Icon name="Next" />
          </Link>
        ))}
      </div>
    </Section>
  );
}

function People({ people }: { people: Colleague[] }) {
  const navigate = useNavigate();
  return (
    <Section
      title="People"
      actions={
        <Button look="ghost" onClick={() => navigate({ to: "/settings/users" })}>
          See all
        </Button>
      }
    >
      <div className="lines">
        <Link className="line" to="/settings/users">
          <span className="stack">
            {people.slice(0, 5).map((person) => (
              <Avatar key={person.id} name={person.name} picture={person.picture} size="small" />
            ))}
          </span>
          <span className="grow">
            <span>{count(people.length, "person", "people")}</span>
          </span>
          <Icon name="Next" />
        </Link>
      </div>
    </Section>
  );
}
