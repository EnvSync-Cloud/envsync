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
import { toast } from "@shell/components/ui/toast";
import { accessOf } from "@shell/lib/access";
import { createSearch, useCreateDialog } from "@shell/lib/search";
import { useAccess, useAct } from "@shell/lib/use-shell";

import { sameIssuer, sourceLabel } from "../../components/security/oidc";
import { SourceForm } from "../../components/security/source-form";
import {
  deleteKeylessSource,
  type KeylessSource,
  loadKeylessSources,
  updateKeylessSource,
} from "../../data/keyless-sign-in.functions";

const NOTE =
  "For build servers and clusters. They prove who they are, so there is no key to store. Each source gets a machine user of its own, and every job it lets in signs in as that user. The user's role decides what it may do, not the repository.";

export const Route = createFileRoute("/_app/settings/keyless-sign-in")({
  staticData: { title: "Keyless Sign-In", note: NOTE },
  validateSearch: createSearch,
  loader: async ({ parentMatchPromise }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    return can.admin && can.has("oidc") ? loadKeylessSources() : [];
  },
  component: KeylessSignIn,
});

const host = (source: KeylessSource) => source.issuer.replace(/^https?:\/\//, "").replace(/\/+$/, "");

function KeylessSignIn() {
  const can = useAccess();
  const rows = Route.useLoaderData();
  const allowed = can.admin && can.has("oidc");
  const [adding, setAdding] = useCreateDialog(allowed);
  const [editing, setEditing] = useState<KeylessSource | null>(null);
  const [menu, question] = useSourceMenu(rows, setEditing);
  const add = (
    <Button look="main" icon="Plus" onClick={() => setAdding(true)}>
      Add source
    </Button>
  );
  return (
    <Page
      title="Keyless Sign-In"
      count={rows.length}
      allowed={allowed}
      needs={
        can.has("oidc")
          ? "Sign-in settings are for Org Admins."
          : "Keyless sign-in isn't part of your organization's plan."
      }
      note={NOTE}
      actions={add}
    >
      <Grid
        label="Keyless sign-in"
        className="tokens"
        rows={rows}
        id={(row) => row.id}
        nameOf={(row) => sourceLabel(row.type)}
        columns={[...columns, menu]}
        onOpen={setEditing}
        empty={
          <Empty sketch="keys" title="Every build server needs a key today" action={add}>
            Let GitHub Actions, Kubernetes and others sign in as themselves, with nothing to copy, store or
            rotate.
          </Empty>
        }
      />
      <SourceForm
        open={adding || !!editing}
        editing={editing}
        existing={rows}
        onClose={() => {
          setAdding(false);
          setEditing(null);
        }}
      />
      {question}
    </Page>
  );
}

const columns: GridColumn<KeylessSource>[] = [
  {
    id: "name",
    label: "Where it runs",
    width: "minmax(190px, 1.2fr)",
    phone: "title",
    cell: (row) => (
      <>
        <ServiceMark name={sourceLabel(row.type)} />
        <span className="two">
          <span>{sourceLabel(row.type)}</span>
          <small title={row.issuer}>{host(row)}</small>
        </span>
      </>
    ),
  },
  {
    id: "who",
    label: "Who gets in",
    width: "minmax(180px, 1.5fr)",
    phone: "meta",
    cell: ({ subjects: [first, ...others] }) =>
      first ? (
        <span className="two">
          <code className="dim" title={[first, ...others].join("\n")}>
            {first}
          </code>
          {others.length > 0 && <small>and {others.length} more</small>}
        </span>
      ) : (
        <span className="warn-text">Nobody</span>
      ),
  },
  {
    id: "as",
    label: "Signs in as",
    width: "minmax(120px, 0.7fr)",
    cell: () => <span className="cut dim">Its own machine user</span>,
  },
  {
    id: "state",
    label: "Status",
    width: "60px",
    phone: "side",
    cell: (row) => <Badge tone={row.on ? "good" : "plain"}>{row.on ? "On" : "Off"}</Badge>,
  },
];

function useSourceMenu(rows: KeylessSource[], edit: (row: KeylessSource) => void) {
  const act = useAct();
  const [ask, question] = useAsk();
  const toggle = (row: KeylessSource) => {
    const label = sourceLabel(row.type);
    const other = rows.find((one) => one.on && one.id !== row.id && sameIssuer(one.issuer, row.issuer));
    if (!row.on && other) {
      toast.error(`${sourceLabel(other.type)} already uses this issuer`, {
        description: "Turn that one off first. With two on, neither can sign in.",
      });
      return;
    }
    void act(() => updateKeylessSource({ data: { id: row.id, on: !row.on } }), {
      done: `${label} is ${row.on ? "off" : "on"}`,
    });
  };
  const column: GridColumn<KeylessSource> = {
    id: "acts",
    label: "",
    width: "34px",
    align: "end",
    phone: "side",
    cell: (row) => {
      const label = sourceLabel(row.type);
      return (
        <Menu
          label={`More for ${label}, ${host(row)}`}
          acts={[
            { label: "Edit", icon: "Edit", run: () => edit(row) },
            {
              label: row.on ? "Turn off" : "Turn on",
              icon: row.on ? "Hide" : "Show",
              run: () => toggle(row),
            },
            {
              label: "Delete",
              icon: "Trash",
              danger: true,
              line: true,
              run: () =>
                ask({
                  title: `Delete ${label}?`,
                  body: "Builds that sign in this way will fail.",
                  action: "Delete",
                  run: () => act(() => deleteKeylessSource({ data: row.id }), { done: `${label} deleted` }),
                }),
            },
          ]}
        />
      );
    },
  };
  return [column, question] as const;
}
