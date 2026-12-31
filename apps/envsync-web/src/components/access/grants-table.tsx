import type { CSSProperties } from "react";

import { Button, IconButton } from "@/components/ui/button";
import { useAsk } from "@/components/ui/dialog";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { EnvMark, Person } from "@/components/ui/marks";
import { Pick } from "@/components/ui/pick";
import { Empty } from "@/components/ui/states";
import { toast } from "@/components/ui/toast";
import { changeAccess, type ProjectAccess, revokeAccess } from "@/data/access.functions";
import type { Environment } from "@/data/session.functions";
import { useAct, useProject } from "@/lib/use-shell";

import { type Grant, grantId, type Level, LEVELS, type Subject } from "./grants";

export const nameOf = ({ people, teams }: ProjectAccess, { type, subject }: Subject) =>
  (type === "user" ? people : teams).find((one) => one.id === subject)?.name ?? "Someone who left";

const environmentOf = (environments: Environment[], env: string | null) =>
  environments.find((one) => one.id === env)?.name ?? "a deleted environment";

function Who({ access, grant }: { access: ProjectAccess; grant: Grant }) {
  if (grant.type === "user") return <Person user={access.people.find((one) => one.id === grant.subject)} />;
  const team = access.teams.find((one) => one.id === grant.subject);
  const name = team?.name ?? "A deleted team";
  return (
    <span className="env-name">
      <span className="team-mark" style={{ "--c": team?.color ?? "#888" } as CSSProperties} aria-hidden="true">
        {[...(team?.name ?? "?")][0]?.toUpperCase()}
      </span>
      <span title={name}>{name}</span>
    </span>
  );
}

function Where({ env, environments }: { env: string | null; environments: Environment[] }) {
  if (!env) return <span className="dim">Every environment</span>;
  const found = environments.find((one) => one.id === env);
  return (
    <span className="env-name">
      <EnvMark color={found?.color ?? "#888"} closed={found?.isProtected} />
      <span>Only {found?.name ?? "a deleted one"}</span>
    </span>
  );
}

export function GrantsTable({ access, onGrant }: { access: ProjectAccess; onGrant: () => void }) {
  const { id: projectId, environments } = useProject();
  const act = useAct();
  const [ask, question] = useAsk();
  const { grants } = access;
  const name = (grant: Grant) => nameOf(access, grant);
  const where = ({ env }: Grant) => (env ? `only ${environmentOf(environments, env)}` : "every environment");
  const hasSeveral = ({ type, subject }: Grant) =>
    grants.filter((one) => one.type === type && one.subject === subject).length > 1;

  const change = (grant: Grant, level: Level) =>
    act(() => changeAccess({ data: { projectId, grant, level } }), {
      done: `${name(grant)} is now ${level === "viewer" ? "a viewer" : `an ${level}`}`,
      description: grant.env ? `In ${environmentOf(environments, grant.env)} only.` : undefined,
    });
  const revoke = (grant: Grant) =>
    ask({
      title: `Revoke access for ${name(grant)}?`,
      body: `This is their grant for ${where(grant)}. They lose it right away. Other grants, and anything their role or a team gives them, stay.`,
      action: "Revoke",
      run: async () => {
        const done = await act(() => revokeAccess({ data: { projectId, grant } }));
        if (done === false) return false;
        toast(`Access revoked for ${name(grant)}`);
      },
    });

  const columns: GridColumn<Grant>[] = [
    {
      id: "who",
      label: "Who",
      width: "minmax(180px, 1.4fr)",
      phone: "title",
      cell: (grant) => <Who access={access} grant={grant} />,
    },
    {
      id: "type",
      label: "Type",
      width: "120px",
      cell: (grant) => <span className="dim">{grant.type === "user" ? "Person" : "Team"}</span>,
    },
    {
      id: "env",
      label: "Where",
      width: "minmax(130px, 0.8fr)",
      phone: "meta",
      cell: (grant) => <Where env={grant.env} environments={environments} />,
    },
    {
      id: "level",
      label: "Access",
      width: "150px",
      phone: "side",
      cell: (grant) => (
        <>
          <Pick
            bare
            label={`Access for ${name(grant)}${hasSeveral(grant) ? `, ${where(grant)}` : ""}`}
            value={grant.level}
            onPick={(level) => level !== grant.level && void change(grant, level)}
            options={LEVELS}
          />
          <IconButton
            className="only-narrow"
            icon="Trash"
            label={`Revoke for ${name(grant)}, ${where(grant)}`}
            onClick={() => revoke(grant)}
          />
        </>
      ),
    },
    {
      id: "acts",
      label: "",
      width: "90px",
      align: "end",
      cell: (grant) => (
        <Button
          look="ghost"
          aria-label={hasSeveral(grant) ? `Revoke for ${name(grant)}, ${where(grant)}` : undefined}
          onClick={() => revoke(grant)}
        >
          Revoke
        </Button>
      ),
    },
  ];

  return (
    <>
      <Grid
        label="Direct grants"
        rows={grants}
        id={grantId}
        columns={columns}
        nameOf={name}
        empty={
          <Empty
            sketch="people"
            title="Nobody has been given access here"
            action={
              <Button look="main" icon="Plus" onClick={onGrant}>
                Grant access
              </Button>
            }
          >
            People whose role covers every project can already get in. Give anyone else access here, one person or
            a whole team at a time.
          </Empty>
        }
      />
      {question}
    </>
  );
}
