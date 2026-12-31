import { createFileRoute } from "@tanstack/react-router";
import { Suspense, use, useState } from "react";

import { type Explanation, ExplainDialog } from "@/components/settings/explain-dialog";
import { TeamDialog } from "@/components/settings/team-dialog";
import { Button } from "@/components/ui/button";
import { useAsk } from "@/components/ui/dialog";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Avatar } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { Page } from "@/components/ui/page";
import { Empty } from "@/components/ui/states";
import { deleteTeam, loadStaff, loadTeamProjects, type Staff } from "@/data/people.functions";
import { accessOf } from "@/lib/access";
import { unlessDpopChallenge } from "@/lib/app-error";
import { count } from "@/lib/format";
import { leavesNoAdmin, NO_ADMIN, type Team } from "@/lib/roles";
import { useAccess, useAct, useShell } from "@/lib/use-shell";

type TeamProjects = Promise<Record<string, string[]> | null>;

const NOTE =
  "Team members keep their own role and also get the team's role.";

export const Route = createFileRoute("/_app/settings/teams")({
  staticData: { title: "Teams", note: NOTE },
  loader: async ({ parentMatchPromise }) => {
    const shell = (await parentMatchPromise).loaderData!;
    const can = accessOf(shell);
    if (!can.view) return null;
    const places = shell.projects.map(({ id, name, environments }) => ({
      id,
      name,
      environments: environments.map((env) => env.id),
    }));
    // Reads what every project and environment is shared with, so the page doesn't wait for it.
    const projects: TeamProjects = can.projects
      ? loadTeamProjects({ data: places }).catch(unlessDpopChallenge(null))
      : Promise.resolve(null);
    return { projects, staff: await loadStaff() };
  },
  component: function TeamsPage() {
    const data = Route.useLoaderData();
    return data ? <Teams {...data} /> : <Page title="Teams" allowed={false} />;
  },
});

function TeamProjectNames({ id, projects }: { id: string; projects: TeamProjects }) {
  const all = use(projects);
  const names = all?.[id]?.join(", ");
  return (
    <span className="cut dim" title={names}>
      {all ? names || "None" : "Couldn't load"}
    </span>
  );
}

function Teams({ staff, projects }: { staff: Staff; projects: TeamProjects }) {
  const { users, roles, teams } = staff;
  const { org } = useShell();
  const can = useAccess();
  const act = useAct();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Team | null>(null);
  const [refusal, setRefusal] = useState<Explanation | null>(null);
  const [ask, question] = useAsk();
  const userOf = (id: string) => users.find((user) => user.id === id);

  const remove = (team: Team) => {
    if (leavesNoAdmin({ ...staff, teams: teams.filter((one) => one.id !== team.id) })) {
      return setRefusal({ title: `${team.name} makes someone an admin`, body: NO_ADMIN });
    }
    const one = team.members.length === 1;
    ask({
      title: `Delete ${team.name}?`,
      action: "Delete team",
      body: `${count(team.members.length, "person", "people")} ${one ? "stays" : "stay"} in ${org.name} but ${one ? "loses" : "lose"} what this team gave them.`,
      run: async () =>
        (await act(() => deleteTeam({ data: team.id }), { done: `${team.name} deleted` })) !== false,
    });
  };

  const columns: GridColumn<Team>[] = [
    {
      id: "name",
      label: "Team",
      width: "minmax(190px, 1.4fr)",
      phone: "title",
      cell: (team) => (
        <>
          <span className="team-mark" style={{ "--c": team.color } as object} aria-hidden="true">
            {[...team.name][0]?.toUpperCase()}
          </span>
          <span className="two">
            <span title={team.name}>{team.name}</span>
            {team.description && <small title={team.description}>{team.description}</small>}
          </span>
        </>
      ),
    },
    {
      id: "members",
      label: "Members",
      width: "150px",
      phone: "side",
      cell: (team) => (
        <span className="stack" title={team.members.map((id) => userOf(id)?.name).join(", ")}>
          {team.members.slice(0, 4).map((id) => (
            <Avatar key={id} name={userOf(id)?.name} picture={userOf(id)?.picture} size="small" />
          ))}
          <span className="dim">{team.members.length}</span>
        </span>
      ),
    },
    {
      id: "role",
      label: "Team role",
      width: "130px",
      phone: "meta",
      cell: (team) =>
        roles.find((role) => role.id === team.roleId)?.name ?? <span className="dim">No team role</span>,
    },
    // The API lets only people who manage projects see who has access to them.
    ...(can.projects
      ? [
          {
            id: "projects",
            label: "Projects",
            width: "minmax(120px, 0.7fr)",
            cell: (team: Team) => (
              <Suspense fallback={<span className="dim">Loading…</span>}>
                <TeamProjectNames id={team.id} projects={projects} />
              </Suspense>
            ),
          },
        ]
      : []),
    ...(can.people
      ? [
          {
            id: "acts",
            label: "",
            width: "34px",
            align: "end" as const,
            cell: (team: Team) => (
              <Menu
                label={`More for ${team.name}`}
                acts={[
                  { label: "Edit", icon: "Edit", run: () => setEditing(team) },
                  { label: "Delete", icon: "Trash", danger: true, run: () => remove(team) },
                ]}
              />
            ),
          },
        ]
      : []),
  ];

  const createButton = can.people && (
    <Button look="main" icon="Plus" onClick={() => setCreating(true)}>
      New team
    </Button>
  );
  return (
    <Page
      title="Teams"
      count={teams.length}
      note={NOTE}
      actions={createButton}
    >
      <Grid
        label="Teams"
        rows={teams}
        id={(team) => team.id}
        nameOf={(team) => team.name}
        columns={columns}
        onOpen={can.people ? setEditing : undefined}
        empty={
          <Empty sketch="people" title="No teams yet" action={createButton}>
            Put people in a team, then give the whole team access to a project at once.
          </Empty>
        }
      />
      <TeamDialog
        open={creating || editing !== null}
        editing={editing}
        staff={staff}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        onDelete={remove}
      />
      <ExplainDialog about={refusal} onClose={() => setRefusal(null)} />
      {question}
    </Page>
  );
}
