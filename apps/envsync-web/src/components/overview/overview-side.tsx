import { Link, useNavigate } from "@tanstack/react-router";
import { type ReactNode, use } from "react";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Avatar, Status } from "@/components/ui/marks";
import { Section } from "@/components/ui/states";
import type { AccessSummary, EndingToken } from "@/data/overview.functions";
import type { Colleague } from "@/data/projects.functions";
import { count, timeLeft } from "@/lib/format";
import { projectPath } from "@/lib/nav";
import { useProject, useShell } from "@/lib/use-shell";

type LineProps = { page: string; search?: object; children: ReactNode };

function Line({ page, search, children }: LineProps) {
  const project = useProject();
  return (
    <Link className="line" to={projectPath(project.id, page) as string} search={search as never}>
      {children}
      <Icon name="Next" />
    </Link>
  );
}

export function WaitingRequests({ people }: { people: Colleague[] }) {
  const project = useProject();
  const { requests } = useShell();
  const open = requests.filter(
    ({ projectId, status }) => projectId === project.id && (status === "pending" || status === "failed"),
  );
  return (
    <Section title="Waiting for a decision">
      {open.length ? (
        <div className="lines">
          {open.slice(0, 4).map(({ id, title, status, by }) => (
            <Line key={id} page="approvals" search={{ request: id }}>
              <Status status={status} />
              <span className="grow">
                <span className="cut" title={title}>
                  {title}
                </span>
                <small className="cut">
                  {people.find((person) => person.id === by)?.name ?? "Someone who left"}
                </small>
              </span>
            </Line>
          ))}
        </div>
      ) : (
        <p className="nothing">Nothing is waiting.</p>
      )}
    </Section>
  );
}

export function EndingTokens({ tokens }: { tokens: Promise<EndingToken[]> }) {
  const ending = use(tokens);
  if (!ending.length) return null;
  return (
    <Section title="Worth a look">
      <div className="lines">
        {ending.map(({ id, name, expiresAt }) => {
          const left = timeLeft(expiresAt);
          return (
            <Line key={id} page="settings">
              <Icon name="Key" />
              <span className="grow">
                <span suppressHydrationWarning>
                  {left === "Expired" ? `${name} has expired` : `${name} expires ${left}`}
                </span>
                <small>Service token</small>
              </span>
            </Line>
          );
        })}
      </div>
    </Section>
  );
}

export function AccessLines({ access, people }: { access: Promise<AccessSummary>; people: Colleague[] }) {
  const project = useProject();
  const navigate = useNavigate();
  const { people: given, teams, partial } = use(access);
  const whole = given.length + teams;
  const names = [given.length && count(given.length, "person", "people"), teams && count(teams, "team")];
  const note = () => {
    if (!whole) return "Nobody was given the whole project";
    return partial ? `Given access here, and ${partial} more to some environments` : "Given access here";
  };
  return (
    <Section
      title="Access"
      actions={
        <Button look="ghost" onClick={() => navigate({ to: projectPath(project.id, "access") })}>
          Manage
        </Button>
      }
    >
      {whole + partial ? (
        <div className="lines">
          <Line page="access">
            <span className="stack grow-0">
              {given.slice(0, 4).map((id) => {
                const person = people.find((one) => one.id === id);
                return <Avatar key={id} name={person?.name} picture={person?.picture} size="small" />;
              })}
            </span>
            <span className="grow">
              <span>{names.filter(Boolean).join(" and ") || `${partial} to some environments`}</span>
              <small>{note()}</small>
            </span>
          </Line>
        </div>
      ) : (
        <p className="nothing">Only people whose role covers every project.</p>
      )}
    </Section>
  );
}
