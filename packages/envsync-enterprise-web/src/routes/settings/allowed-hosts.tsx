import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@shell/components/ui/button";
import { useAsk } from "@shell/components/ui/dialog";
import { Grid } from "@shell/components/ui/grid";
import { Person, Time } from "@shell/components/ui/marks";
import { Page } from "@shell/components/ui/page";
import { QuickForm } from "@shell/components/ui/quick-form";
import { Empty } from "@shell/components/ui/states";
import { loadPeople } from "@shell/data/projects.functions";
import { count } from "@shell/lib/format";
import { useAccess, useAct } from "@shell/lib/use-shell";

import { allowHost, loadAllowedHosts, removeHost } from "../../data/password-rules.functions";

const NOTE =
  "EnvSync reaches a database only at a host on this list. Temporary passwords and rotation both use it.";

export const Route = createFileRoute("/_app/settings/allowed-hosts")({
  staticData: { title: "Allowed Hosts", note: NOTE },
  loader: async () => {
    const [hosts, people] = await Promise.all([loadAllowedHosts(), loadPeople()]);
    return { hosts, people };
  },
  component: AllowedHosts,
});

const NAME = /^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$/;

function AllowedHosts() {
  const { hosts, people } = Route.useLoaderData();
  const can = useAccess();
  const act = useAct();
  const [ask, question] = useAsk();
  const [adding, setAdding] = useState(false);
  const included = can.has("dynamic_secrets");

  // Which hosts the rotations use isn't known here: the API keeps their settings to itself.
  const remove = ({ id, host, databases }: (typeof hosts)[number]) =>
    ask({
      title: `Remove ${host}?`,
      body: databases
        ? `Used by ${count(databases, "database")}. New temporary passwords there, and any rotation that uses it, fail until it is back on the list.`
        : "No database here uses it. If a rotation does, it fails until the host is back on the list.",
      action: "Remove",
      run: async () => (await act(() => removeHost({ data: id }), { done: `${host} removed` })) !== false,
    });

  const add = (
    <Button look="main" icon="Plus" onClick={() => setAdding(true)}>
      Add host
    </Button>
  );

  return (
    <Page
      title="Allowed Hosts"
      count={hosts.length}
      allowed={can.admin && included}
      needs={included ? "Allowed hosts are for Org Admins." : "Your plan doesn't include temporary passwords."}
      note={NOTE}
      actions={add}
    >
      <Grid
        label="Allowed hosts"
        className="tokens"
        rows={hosts}
        id={({ id }) => id}
        nameOf={({ host }) => host}
        columns={[
          {
            id: "host",
            label: "Host",
            width: "minmax(190px, 1.4fr)",
            phone: "title",
            cell: ({ host }) => (
              <code className="cut" title={host}>
                {host}
              </code>
            ),
          },
          {
            id: "used",
            label: "Used by",
            width: "minmax(170px, 1fr)",
            phone: "meta",
            cell: ({ databases }) => (
              <span className="cut dim">{databases ? count(databases, "database") : "No database yet"}</span>
            ),
          },
          {
            id: "by",
            label: "Added by",
            width: "minmax(130px, 0.8fr)",
            cell: ({ by }) => <Person user={people.find(({ id }) => id === by)} />,
          },
          {
            id: "at",
            label: "Added",
            width: "110px",
            cell: ({ at }) => (
              <span className="dim">
                <Time at={at} />
              </span>
            ),
          },
          {
            id: "acts",
            label: "",
            width: "80px",
            align: "end",
            phone: "side",
            cell: (row) => (
              <Button look="ghost" aria-label={`Remove ${row.host}`} onClick={() => remove(row)}>
                Remove
              </Button>
            ),
          },
        ]}
        empty={
          <Empty sketch="keys" title="No hosts allowed yet" action={add}>
            Until a host is here, EnvSync can't reach any database. Add the ones your temporary passwords and rotations
            need.
          </Empty>
        }
      />
      <QuickForm
        open={adding}
        onClose={() => setAdding(false)}
        title="Add host"
        submit="Add host"
        start={() => ({ host: "" })}
        fields={[
          {
            id: "host",
            label: "Host",
            as: "code",
            placeholder: "db.company.internal",
            hint: "Only the name or the IP address, without https:// or a port.",
            check: (form) => {
              const host = form.host.trim().toLowerCase();
              if (!host) return "Type the host.";
              if (!NAME.test(host)) return "Only the name or the IP address, like db.company.internal.";
              return hosts.some((one) => one.host === host) && "That host is already on the list.";
            },
          },
        ]}
        onSave={async (form) => {
          const host = form.host.trim().toLowerCase();
          return (await act(() => allowHost({ data: host }), { done: `${host} is allowed` })) !== false;
        }}
      />
      {question}
    </Page>
  );
}
