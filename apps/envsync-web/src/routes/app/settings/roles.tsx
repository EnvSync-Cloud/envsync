import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { type Explanation, ExplainDialog } from "@/components/settings/explain-dialog";
import { RoleDialog } from "@/components/settings/role-dialog";
import { Button } from "@/components/ui/button";
import { useAsk } from "@/components/ui/dialog";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Badge } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { Page } from "@/components/ui/page";
import { deleteRole, type Invite, loadInvites, loadStaff, type Staff } from "@/data/people.functions";
import { accessOf } from "@/lib/access";
import { count } from "@/lib/format";
import { accessLevel, alsoCovers, leavesNoAdmin, NO_ADMIN, type Role } from "@/lib/roles";
import { useAct } from "@/lib/use-shell";

export const Route = createFileRoute("/_app/settings/roles")({
  staticData: { title: "Roles" },
  loader: async ({ parentMatchPromise }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    if (!can.roles) return null;
    const [staff, invites] = await Promise.all([loadStaff(), can.people ? loadInvites() : []]);
    return { staff, invites };
  },
  component: function RolesPage() {
    const data = Route.useLoaderData();
    return data ? (
      <Roles {...data} />
    ) : (
      <Page title="Roles" allowed={false} needs="Roles are for Org Admins." />
    );
  },
});

function Roles({ staff, invites }: { staff: Staff; invites: Invite[] }) {
  const { users, roles, teams } = staff;
  const act = useAct();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Role | null>(null);
  const [refusal, setRefusal] = useState<Explanation | null>(null);
  const [ask, question] = useAsk();
  const holders = (role: Role) => users.filter((user) => user.roleId === role.id).length;

  const remove = (role: Role) => {
    const held = holders(role);
    const lastAdmin = leavesNoAdmin({ ...staff, roles: roles.filter((one) => one.id !== role.id) });
    if (held || lastAdmin) {
      const who = count(held, "person has", "people have");
      return setRefusal({
        title: `${role.name} is still in use`,
        body: held ? `${who} this role. Give them another one under Users, then delete it.` : NO_ADMIN,
      });
    }
    const through = teams.filter((team) => team.roleId === role.id).map((team) => team.name);
    // The database deletes invitations along with their role.
    const waiting = invites.filter((invite) => !invite.accepted && invite.roleId === role.id).length;
    const lost = waiting > 0 && ` ${count(waiting, "invitation")} with this role ${waiting === 1 ? "goes" : "go"} too.`;
    const effect = through.length
      ? `${through.join(", ")} gives this role to its members, so they lose what it covers.`
      : "Nobody has this role now, so nobody loses access.";
    ask({
      title: `Delete ${role.name}?`,
      action: "Delete role",
      body: `${effect}${lost || ""}`,
      run: async () =>
        (await act(() => deleteRole({ data: role.id }), { done: `${role.name} deleted` })) !== false,
    });
  };

  const columns: GridColumn<Role>[] = [
    {
      id: "name",
      label: "Role",
      width: "minmax(150px, 1fr)",
      phone: "title",
      cell: (role) => (
        <>
          <span className="cut" title={role.name}>
            {role.name}
          </span>
          {role.builtIn && <Badge>Built in</Badge>}
        </>
      ),
    },
    { id: "level", label: "Access", width: "110px", phone: "side", cell: accessLevel },
    {
      id: "features",
      label: "Also covers",
      width: "minmax(160px, 1.3fr)",
      cell: (role) => (
        <span className="cut dim" title={alsoCovers(role)}>
          {alsoCovers(role)}
        </span>
      ),
    },
    {
      id: "assigned",
      label: "People",
      width: "80px",
      align: "end",
      phone: "meta",
      cell: (role) => <span className="num">{count(holders(role), "person", "people")}</span>,
    },
    {
      id: "acts",
      label: "",
      width: "34px",
      align: "end",
      cell: (role) => (
        <Menu
          label={`More for ${role.name}`}
          acts={[
            {
              label: role.builtIn ? "See what it covers" : "Edit",
              icon: role.builtIn ? "Show" : "Edit",
              run: () => setEditing(role),
            },
            !role.builtIn && { label: "Delete", icon: "Trash", danger: true, run: () => remove(role) },
          ]}
        />
      ),
    },
  ];

  return (
    <Page
      title="Roles"
      count={roles.length}
      actions={
        <Button look="main" icon="Plus" onClick={() => setCreating(true)}>
          New role
        </Button>
      }
    >
      <Grid
        label="Roles"
        rows={roles}
        id={(role) => role.id}
        nameOf={(role) => role.name}
        columns={columns}
        onOpen={setEditing}
      />
      <RoleDialog
        open={creating || editing !== null}
        editing={editing}
        staff={staff}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
      />
      <ExplainDialog about={refusal} onClose={() => setRefusal(null)} />
      {question}
    </Page>
  );
}
