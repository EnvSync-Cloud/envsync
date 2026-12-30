import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { InviteDialog } from "@/components/settings/invite-dialog";
import { InviteGrid } from "@/components/settings/invite-grid";
import { MemberGrid } from "@/components/settings/member-grid";
import { NoMatch } from "@/components/settings/no-match";
import { type RoleHolder, RolePickDialog } from "@/components/settings/role-pick-dialog";
import { Button } from "@/components/ui/button";
import { Page, Search } from "@/components/ui/page";
import { Segments } from "@/components/ui/pick";
import { Empty } from "@/components/ui/states";
import { WaitingSearch, WaitingTabs } from "@/components/ui/waiting-tools";
import { type Invite, loadInvites, loadStaff, type Staff } from "@/data/people.functions";
import { accessOf } from "@/lib/access";
import { pageHasFocus, useHotkey } from "@/lib/hotkeys";
import { createSearch, useCreateDialog } from "@/lib/search";
import { useAccess } from "@/lib/use-shell";

export const Route = createFileRoute("/_app/settings/users")({
  staticData: { title: "Users", waiting: WaitingUsers },
  validateSearch: createSearch,
  loader: async ({ parentMatchPromise }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    if (!can.view) return null;
    const [staff, invites] = await Promise.all([loadStaff(), can.people ? loadInvites() : []]);
    return { staff, invites };
  },
  component: function UsersPage() {
    const data = Route.useLoaderData();
    return data ? <Users {...data} /> : <Page title="Users" allowed={false} />;
  },
});

function Users({ staff, invites }: { staff: Staff; invites: Invite[] }) {
  const can = useAccess();
  const [tab, setTab] = useState<"members" | "invites">("members");
  const [query, setQuery] = useState("");
  const [inviting, setInviting] = useCreateDialog(can.people);
  const [holder, setHolder] = useState<RoleHolder | null>(null);
  useHotkey("c", () => can.people && setInviting(true), { when: pageHasFocus });

  const words = query.trim().toLowerCase();
  const members = staff.users.filter((user) => `${user.name} ${user.email}`.toLowerCase().includes(words));
  const sent = invites.filter((invite) => invite.email.toLowerCase().includes(words));
  const clear = () => setQuery("");
  const inviteButton = (keys?: string) =>
    can.people && (
      <Button look="main" icon="Mail" keys={keys} onClick={() => setInviting(true)}>
        Invite someone
      </Button>
    );

  return (
    <Page
      title="Users"
      count={staff.users.length}
      actions={inviteButton("c")}
      tools={
        <>
          {can.people && (
            <Segments
              label="Show"
              value={tab}
              onPick={setTab}
              options={[
                { value: "members", label: "Members", count: staff.users.length },
                { value: "invites", label: "Invitations", count: invites.length },
              ]}
            />
          )}
          <Search value={query} onChange={setQuery} label="Search people" />
        </>
      }
    >
      {tab === "members" ? (
        <>
          <MemberGrid
            rows={members}
            staff={staff}
            onRole={(member) => setHolder({ ...member, invited: false })}
            empty={<NoMatch title={`Nobody matches “${query}”`} onClear={clear} />}
          />
          {staff.users.length === 1 && !query && (
            <Empty sketch="people" title="It's just you so far" action={inviteButton()}>
              Invite the people you share secrets with. You choose what each of them can see and change.
            </Empty>
          )}
        </>
      ) : (
        <InviteGrid
          rows={sent}
          roles={staff.roles}
          onRole={(invite) => setHolder({ ...invite, name: invite.email, invited: true })}
          empty={
            query ? (
              <NoMatch title={`No invitation matches “${query}”`} onClear={clear} />
            ) : (
              <Empty sketch="people" title="No invitations" action={inviteButton()}>
                People you invite wait here until they accept.
              </Empty>
            )
          }
        />
      )}
      <InviteDialog
        open={inviting}
        staff={staff}
        invites={invites}
        onClose={() => setInviting(false)}
        onSent={() => setTab("invites")}
      />
      <RolePickDialog holder={holder} staff={staff} onClose={() => setHolder(null)} />
    </Page>
  );
}

function WaitingUsers() {
  return (
    <>
      {useAccess().people && (
        <WaitingTabs options={[{ value: "members", label: "Members" }, { value: "invites", label: "Invitations" }]} />
      )}
      <WaitingSearch label="Search people" />
    </>
  );
}
