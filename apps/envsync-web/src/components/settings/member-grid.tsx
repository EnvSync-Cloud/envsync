import type { ReactNode } from "react";

import { useAsk } from "@/components/ui/dialog";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Badge, Person, Time } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { type Member, removeUser, type Staff } from "@/data/people.functions";
import { copy } from "@/lib/copy";
import { adminThroughTeam, leavesNoAdmin } from "@/lib/roles";
import { useAccess, useAct, useShell } from "@/lib/use-shell";

type MemberGridProps = {
  rows: Member[];
  staff: Staff;
  empty: ReactNode;
  onRole: (member: Member) => void;
};

export function MemberGrid({ rows, staff, empty, onRole }: MemberGridProps) {
  const { me, org } = useShell();
  const can = useAccess();
  const act = useAct();
  const [ask, question] = useAsk();
  const { users, roles, teams } = staff;

  const teamsOf = (member: Member) =>
    teams
      .filter((team) => team.members.includes(member.id))
      .map((team) => team.name)
      .join(", ");
  /** Without them, or without their own role, nobody would be an admin. */
  const lastAdmin = (member: Member) =>
    leavesNoAdmin({ ...staff, users: users.filter((user) => user.id !== member.id) });
  const lastOwnAdmin = (member: Member) =>
    leavesNoAdmin({
      ...staff,
      users: users.map((user) => (user.id === member.id ? { ...user, roleId: "" } : user)),
    });

  const remove = (member: Member) =>
    ask({
      title: `Remove ${member.name}?`,
      action: "Remove user",
      body: `They lose access to ${org.name} right away, with their teams and project grants. What they changed stays in the history.`,
      run: async () =>
        (await act(() => removeUser({ data: member.id }), { done: `${member.name} removed` })) !== false,
    });

  const columns: GridColumn<Member>[] = [
    {
      id: "name",
      label: "Name",
      width: "minmax(200px, 1.4fr)",
      phone: "title",
      sort: (a, b) => a.name.localeCompare(b.name),
      cell: (member) => (
        <>
          <Person user={member} mail />
          {member.id === me.id && <Badge>You</Badge>}
        </>
      ),
    },
    {
      id: "role",
      label: "Role",
      width: "minmax(120px, 0.6fr)",
      phone: "meta",
      cell: (member) => (
        <span className="cut">
          {roles.find((role) => role.id === member.roleId)?.name ?? "No role"}
          {adminThroughTeam(staff, member) && <span className="dim">, admin through a team</span>}
        </span>
      ),
    },
    {
      id: "teams",
      label: "Teams",
      width: "minmax(120px, 0.8fr)",
      cell: (member) => (
        <span className="cut dim" title={teamsOf(member)}>
          {teamsOf(member) || "None"}
        </span>
      ),
    },
    {
      id: "seen",
      label: "Last seen",
      width: "110px",
      sort: (a, b) => (b.lastSeen ?? "").localeCompare(a.lastSeen ?? ""),
      cell: (member) => (
        <span className="dim">
          <Time at={member.lastSeen} />
        </span>
      ),
    },
    {
      id: "acts",
      label: "",
      width: "34px",
      align: "end",
      phone: "side",
      cell: (member) => (
        <Menu
          label={`More for ${member.name}`}
          acts={[
            { label: "Copy email", icon: "Copy", run: () => void copy(member.email, "Email") },
            can.people && {
              label: "Edit role",
              icon: "Edit",
              disabled: lastOwnAdmin(member),
              run: () => onRole(member),
            },
            can.people &&
              member.id !== me.id && {
                label: "Remove user",
                icon: "Trash",
                danger: true,
                line: true,
                disabled: lastAdmin(member),
                run: () => remove(member),
              },
          ]}
        />
      ),
    },
  ];
  return (
    <>
      <Grid
        label="Members"
        rows={rows}
        id={(member) => member.id}
        nameOf={(member) => member.name}
        columns={columns}
        empty={empty}
      />
      {question}
    </>
  );
}
