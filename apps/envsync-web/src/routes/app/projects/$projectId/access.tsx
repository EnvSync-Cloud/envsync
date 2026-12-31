import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { GrantDialog } from "@/components/access/grant-dialog";
import { GrantsTable } from "@/components/access/grants-table";
import { ReachTable } from "@/components/access/reach-table";
import { Button } from "@/components/ui/button";
import { Page } from "@/components/ui/page";
import { Segments } from "@/components/ui/pick";
import { WaitingTabs } from "@/components/ui/waiting-tools";
import { loadAccess } from "@/data/access.functions";
import { createSearch, useCreateDialog } from "@/lib/search";
import { useAccess } from "@/lib/use-shell";

const VIEWS = [
  { value: "direct" as const, label: "Direct grants" },
  { value: "effective" as const, label: "Who can get in" },
];

export const Route = createFileRoute("/_app/projects/$projectId/access")({
  staticData: { title: "Access", waiting: () => <WaitingTabs label="View" options={VIEWS} /> },
  validateSearch: createSearch,
  loader: async ({ parentMatchPromise }) => {
    const { id, environments } = (await parentMatchPromise).loaderData!;
    return loadAccess({ data: { projectId: id, envIds: environments.map((env) => env.id) } });
  },
  component: Access,
});

function Access() {
  const access = Route.useLoaderData();
  const can = useAccess();
  const [view, setView] = useState<"direct" | "effective">("direct");
  const [granting, setGranting] = useCreateDialog(can.projects);
  const direct = view === "direct";
  const inside = access?.reach.filter((one) => one.sources.length).length;
  return (
    <Page
      title="Access"
      count={direct ? access?.grants.length : inside}
      allowed={access !== null}
      needs="Only Org Admins see and change who has access."
      actions={
        <Button look="main" icon="Plus" onClick={() => setGranting(true)}>
          Grant access
        </Button>
      }
      tools={
        <>
          <Segments
            label="View"
            value={view}
            onPick={setView}
            options={VIEWS}
          />
          <span className="dim">
            {direct
              ? "Access given here, to one person or a whole team. Only Org Admins change it."
              : "Everyone in the organization, with their role, their teams and what they were given here."}
          </span>
        </>
      }
    >
      {access && (
        <>
          {direct ? <GrantsTable access={access} onGrant={() => setGranting(true)} /> : <ReachTable {...access} />}
          <GrantDialog open={granting} onClose={() => setGranting(false)} access={access} />
        </>
      )}
    </Page>
  );
}
