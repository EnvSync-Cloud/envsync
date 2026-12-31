import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@shell/components/ui/button";
import { useAsk } from "@shell/components/ui/dialog";
import { Icon } from "@shell/components/ui/icon";
import { Page, Search } from "@shell/components/ui/page";
import { Empty, Section } from "@shell/components/ui/states";
import { WaitingSearch } from "@shell/components/ui/waiting-tools";
import { count } from "@shell/lib/format";
import { useAccess, useAct } from "@shell/lib/use-shell";

import { ConnectDialog } from "../../components/integrations/connect-dialog";
import { ConnectedList } from "../../components/integrations/connected-list";
import { ServiceMark } from "../../components/integrations/service-mark";
import { services } from "../../components/integrations/services";
import { loadConnections, switchConnection, type UsedConnection } from "../../data/integrations.functions";

export const Route = createFileRoute("/_app/settings/integrations")({
  staticData: { title: "Integrations", waiting: () => <WaitingSearch label={`Search ${services.length} services`} /> },
  loader: async ({ parentMatchPromise }) => {
    const shell = (await parentMatchPromise).loaderData!;
    return loadConnections({ data: shell.projects.map(({ id }) => id) });
  },
  component: Integrations,
});

function Integrations() {
  const connections = Route.useLoaderData();
  const can = useAccess();
  const act = useAct();
  const [ask, question] = useAsk();
  const [search, setSearch] = useState("");
  const [connecting, setConnecting] = useState<string | null>(null);
  const [again, setAgain] = useState<UsedConnection | null>(null);

  const words = search.trim().toLowerCase();
  const found = services.filter(({ name, group }) => `${name} ${group}`.toLowerCase().includes(words));
  const groups = [...new Set(found.map(({ group }) => group))];

  const turn = async ({ id, name }: UsedConnection, on: boolean) =>
    (await act(() => switchConnection({ data: { id, on } }), { done: `${name} is ${on ? "on" : "off"}` })) !== false;

  const onSwitch = (connection: UsedConnection) => {
    if (connection.state === "inactive") return void turn(connection, true);
    ask({
      title: `Turn off ${connection.name}?`,
      body: connection.places
        ? `${count(connection.places, "place")} can't get new values until you turn it on again. What is there stays there.`
        : "No project uses it. You can turn it on again later.",
      action: "Turn off",
      run: () => turn(connection, false),
    });
  };

  return (
    <Page
      title="Integrations"
      count={connections.length}
      allowed={can.admin && can.has("integrations")}
      needs={can.has("integrations") ? "Connected services are for Org Admins." : "Your plan doesn't include integrations."}
      tools={<Search value={search} onChange={setSearch} label={`Search ${services.length} services`} />}
    >
      <div className="column" data-wide>
        {!words && connections.length > 0 && (
          <Section title="Connected">
            <ConnectedList connections={connections} onNewToken={setAgain} onSwitch={onSwitch} />
          </Section>
        )}
        {groups.map((group) => (
          <Section key={group} title={group}>
            <div className="services">
              {found
                .filter((service) => service.group === group)
                .map(({ id, name }) => (
                  <button key={id} type="button" onClick={() => setConnecting(id)}>
                    <ServiceMark id={id} name={name} />
                    <span className="cut">{name}</span>
                    {connections.some((connection) => connection.service === id) ? (
                      <Icon name="Check" aria-hidden={false} role="img" aria-label="Connected" />
                    ) : (
                      <Icon name="Plus" />
                    )}
                  </button>
                ))}
            </div>
          </Section>
        ))}
        {!found.length && (
          <Empty
            icon="Search"
            title={`No service matches “${search}”`}
            action={<Button onClick={() => setSearch("")}>Clear the search</Button>}
          >
            A webhook can reach almost anything that isn't on the list.
          </Empty>
        )}
      </div>
      <ConnectDialog
        service={connecting}
        again={again}
        onClose={() => {
          setConnecting(null);
          setAgain(null);
        }}
      />
      {question}
    </Page>
  );
}
