import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { ServiceMark } from "@shell/components/brand/service-mark";
import { Button } from "@shell/components/ui/button";
import { useAsk } from "@shell/components/ui/dialog";
import { Grid, type GridColumn } from "@shell/components/ui/grid";
import { Badge } from "@shell/components/ui/marks";
import { Menu } from "@shell/components/ui/menu";
import { Page } from "@shell/components/ui/page";
import { Empty } from "@shell/components/ui/states";
import { accessOf } from "@shell/lib/access";
import { createSearch, useCreateDialog } from "@shell/lib/search";
import { useAccess, useAct } from "@shell/lib/use-shell";

import { DestinationForm, RenameDestination } from "../../components/log-forwarding/destination-form";
import { toolLabel } from "../../components/log-forwarding/destinations";
import {
  deleteDestination,
  type Destination,
  loadDestinations,
  testDestination,
  updateDestination,
} from "../../data/log-forwarding.functions";

const NOTE =
  "A copy of every line in Activity goes here as it happens. The details of a line can include variable values, so send it only where that is fine. If the other side doesn't answer, that line is not sent again.";

export const Route = createFileRoute("/_app/settings/log-forwarding")({
  staticData: { title: "Log Forwarding", note: NOTE },
  validateSearch: createSearch,
  loader: async ({ parentMatchPromise }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    return can.admin && can.has("log_forwarding") ? loadDestinations() : [];
  },
  component: LogForwarding,
});

function LogForwarding() {
  const can = useAccess();
  const rows = Route.useLoaderData();
  const allowed = can.admin && can.has("log_forwarding");
  const [adding, setAdding] = useCreateDialog(allowed);
  const [renaming, setRenaming] = useState<Destination | null>(null);
  const [menu, question] = useDestinationMenu(setRenaming);
  const add = (
    <Button look="main" icon="Plus" onClick={() => setAdding(true)}>
      Add destination
    </Button>
  );
  return (
    <Page
      title="Log Forwarding"
      count={rows.length}
      allowed={allowed}
      needs={
        can.has("log_forwarding")
          ? "Log forwarding is for Org Admins."
          : "Log forwarding isn't part of your organization's plan."
      }
      note={NOTE}
      actions={add}
    >
      <Grid
        label="Destinations"
        className="tokens"
        rows={rows}
        id={(row) => row.id}
        nameOf={(row) => row.name}
        columns={[...columns, menu]}
        empty={
          <Empty sketch="log" title="The log stays in EnvSync" action={add}>
            Send a copy to Datadog, Splunk or another tool your security team already watches.
          </Empty>
        }
      />
      <DestinationForm open={adding} onClose={() => setAdding(false)} />
      <RenameDestination row={renaming} onClose={() => setRenaming(null)} />
      {question}
    </Page>
  );
}

const columns: GridColumn<Destination>[] = [
  {
    id: "name",
    label: "Name",
    width: "minmax(200px, 1.3fr)",
    phone: "title",
    cell: (row) => (
      <>
        <ServiceMark name={toolLabel(row.kind)} />
        <span className="two">
          <span title={row.name}>{row.name}</span>
          <small>{toolLabel(row.kind)}</small>
        </span>
      </>
    ),
  },
  {
    id: "url",
    label: "Address",
    width: "minmax(170px, 1.4fr)",
    phone: "meta",
    cell: ({ address }) =>
      address ? (
        <code className="dim" title={address}>
          {address}
        </code>
      ) : (
        <span className="dim">Hidden, because it holds the key</span>
      ),
  },
  {
    id: "state",
    label: "Status",
    width: "60px",
    phone: "side",
    cell: (row) => <Badge tone={row.on ? "good" : "plain"}>{row.on ? "On" : "Off"}</Badge>,
  },
];

function useDestinationMenu(rename: (row: Destination) => void) {
  const act = useAct();
  const [ask, question] = useAsk();
  const column: GridColumn<Destination> = {
    id: "acts",
    label: "",
    width: "34px",
    align: "end",
    phone: "side",
    cell: (row) => (
      <Menu
        label={`More for ${row.name}`}
        acts={[
          {
            label: "Send a test",
            icon: "Forward",
            disabled: !row.on,
            run: () =>
              act(() => testDestination({ data: row.id }), {
                done: `${row.name} got a test event`,
                failed: `The test didn't reach ${row.name}`,
              }),
          },
          { label: "Rename", icon: "Edit", run: () => rename(row) },
          {
            label: row.on ? "Turn off" : "Turn on",
            icon: row.on ? "Hide" : "Show",
            run: () =>
              act(() => updateDestination({ data: { id: row.id, on: !row.on } }), {
                done: `${row.name} is ${row.on ? "off" : "on"}`,
              }),
          },
          {
            label: "Delete",
            icon: "Trash",
            danger: true,
            line: true,
            run: () =>
              ask({
                title: `Stop sending to ${row.name}?`,
                body: "What it already has stays there.",
                action: "Delete",
                run: () => act(() => deleteDestination({ data: row.id }), { done: `${row.name} deleted` }),
              }),
          },
        ]}
      />
    ),
  };
  return [column, question] as const;
}
