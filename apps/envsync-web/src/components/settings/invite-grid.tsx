import type { ReactNode } from "react";

import { useAsk } from "@/components/ui/dialog";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Badge, Time } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { deleteInvite, type Invite, loadInviteLink } from "@/data/people.functions";
import { copyLater } from "@/lib/copy";
import type { Role } from "@/lib/roles";
import { useAct } from "@/lib/use-shell";

type InviteGridProps = {
  rows: Invite[];
  roles: Role[];
  empty: ReactNode;
  onRole: (invite: Invite) => void;
};

/** Only people who may invite see these. */
export function InviteGrid({ rows, roles, empty, onRole }: InviteGridProps) {
  const act = useAct();
  const [ask, question] = useAsk();
  const remove = (invite: Invite) =>
    ask({
      title: `Delete the invitation for ${invite.email}?`,
      action: "Delete invitation",
      body: invite.accepted ? "It has been used, so nobody loses access." : "The link in their email stops working. You can invite them again.",
      run: async () =>
        (await act(() => deleteInvite({ data: invite.id }), {
          done: `Invitation for ${invite.email} deleted`,
        })) !== false,
    });

  const columns: GridColumn<Invite>[] = [
    {
      id: "mail",
      label: "Email",
      width: "minmax(200px, 1.4fr)",
      phone: "title",
      cell: (invite) => (
        <span className="cut" title={invite.email}>
          {invite.email}
        </span>
      ),
    },
    {
      id: "role",
      label: "Role",
      width: "140px",
      phone: "meta",
      cell: (invite) => roles.find((role) => role.id === invite.roleId)?.name ?? "No role",
    },
    {
      id: "state",
      label: "Status",
      width: "110px",
      phone: "side",
      cell: (invite) => (
        <Badge tone={invite.accepted ? "good" : "warn"}>{invite.accepted ? "Accepted" : "Waiting"}</Badge>
      ),
    },
    {
      id: "at",
      label: "Sent",
      width: "110px",
      cell: (invite) => (
        <span className="dim">
          <Time at={invite.at} />
        </span>
      ),
    },
    {
      id: "acts",
      label: "",
      width: "34px",
      align: "end",
      phone: "side",
      cell: (invite) => (
        <Menu
          label={`More for ${invite.email}`}
          acts={[
            !invite.accepted && {
              label: "Copy link",
              icon: "Link",
              run: () => void copyLater(() => loadInviteLink({ data: invite.id }), "Invitation link"),
            },
            !invite.accepted && { label: "Edit role", icon: "Edit", run: () => onRole(invite) },
            {
              label: "Delete",
              icon: "Trash",
              danger: true,
              line: !invite.accepted,
              run: () => remove(invite),
            },
          ]}
        />
      ),
    },
  ];
  return (
    <>
      <Grid
        label="Invitations"
        rows={rows}
        id={(invite) => invite.id}
        nameOf={(invite) => invite.email}
        columns={columns}
        empty={empty}
      />
      {question}
    </>
  );
}
