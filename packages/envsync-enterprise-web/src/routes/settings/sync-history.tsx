import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@shell/components/ui/button";
import { Page, Panel } from "@shell/components/ui/page";
import { Pick } from "@shell/components/ui/pick";
import { Empty, Note } from "@shell/components/ui/states";
import { WaitingPick } from "@shell/components/ui/waiting-tools";
import { loadPeople } from "@shell/data/projects.functions";
import { formatNumber } from "@shell/lib/format";
import { useAccess, useShell } from "@shell/lib/use-shell";

import { NEVER_REMOVES } from "../../components/integrations/place-dialog";
import { type Send, sendTitle } from "../../components/integrations/places";
import { SendDetails } from "../../components/integrations/send-details";
import { SendList } from "../../components/integrations/send-list";
import { serviceName } from "../../components/integrations/services";
import { useSend } from "../../components/integrations/use-send";
import { loadSyncHistory } from "../../data/integrations.functions";

export const Route = createFileRoute("/_app/settings/sync-history")({
  staticData: { title: "Sync History", note: NEVER_REMOVES, waiting: Waiting },
  loader: async ({ parentMatchPromise }) => {
    const { projects } = (await parentMatchPromise).loaderData!;
    const locked = projects.filter((project) => project.secrets && !project.managed);
    const [history, people] = await Promise.all([
      loadSyncHistory({ data: locked.map(({ id }) => id) }),
      loadPeople(),
    ]);
    return { ...history, people };
  },
  component: SyncHistory,
});

const STATES = { done: "Worked", failed: "Failed", running: "Running" };

function SyncHistory() {
  const { sends, locked, people } = Route.useLoaderData();
  const { projects } = useShell();
  const can = useAccess();
  const navigate = useNavigate();
  const { send, isSending } = useSend();
  const [service, setService] = useState("all");
  const [state, setState] = useState("all");
  const [openId, setOpenId] = useState<string | null>(null);

  const shown = sends.filter(
    (one) => (service === "all" || one.service === service) && (state === "all" || one.state === state),
  );
  const open = sends.find((one) => one.id === openId);
  const lockedNames = projects.filter(({ id }) => locked.includes(id)).map(({ name }) => name);
  const openIntegrations = () => navigate({ to: "/settings/integrations" });
  const size = (of: Send["state"]) => sends.filter((one) => one.state === of).length;
  const totals: [string, number][] = [
    ["All", sends.length],
    ["Worked", size("done")],
    ["Failed", size("failed")],
    ["Running", size("running")],
  ];

  return (
    <Page
      title="Sync History"
      count={sends.length}
      allowed={can.admin && can.has("integrations")}
      needs={
        can.has("integrations")
          ? "Sends for every project are for Org Admins. A project's Integrations page shows its own."
          : "Your plan doesn't include integrations."
      }
      note={NEVER_REMOVES}
      tools={
        sends.length > 0 && (
          <>
            <Pick
              label="Service"
              value={service}
              onPick={setService}
              options={[
                { value: "all", label: "Every service" },
                ...[...new Set(sends.map((one) => one.service))].map((id) => ({ value: id, label: serviceName(id) })),
              ]}
            />
            <Pick
              label="Status"
              value={state}
              onPick={setState}
              options={[
                { value: "all", label: "Any status" },
                ...Object.entries(STATES).map(([value, label]) => ({ value, label })),
              ]}
            />
          </>
        )
      }
      side={
        <Panel open={!!open} onClose={() => setOpenId(null)} name="Send" title={open && `To ${sendTitle(open)}`}>
          {open && (
            <SendDetails send={open}>
              {open.state === "failed" && open.projectId && (
                <Button
                  icon="Sync"
                  busy={isSending(open.projectId, open.service) && "Sending"}
                  onClick={async () => {
                    const next = await send(open.projectId!, open.service);
                    if (next) setOpenId(next.id);
                  }}
                >
                  Retry
                </Button>
              )}
              {open.error?.includes("is turned off") && (
                <Button look="ghost" onClick={openIntegrations}>
                  Open Integrations
                </Button>
              )}
            </SendDetails>
          )}
        </Panel>
      }
    >
      {sends.length > 0 && (
        <dl className="totals">
          {totals.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd data-bad={(name === "Failed" && value > 0) || undefined}>{formatNumber(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {lockedNames.length > 0 && (
        <div className="strip">
          <Note icon="Lock" tone="warn">
            Only you hold the key for {lockedNames.join(", ")}, so EnvSync can't send those secrets. An environment
            with only variables still goes out.
          </Note>
        </div>
      )}
      <SendList
        everywhere
        sends={shown}
        people={people}
        openId={openId}
        onOpen={setOpenId}
        empty={
          sends.length ? (
            <Empty
              icon="Filter"
              title="No send matches"
              action={
                <Button
                  onClick={() => {
                    setService("all");
                    setState("all");
                  }}
                >
                  Clear the filters
                </Button>
              }
            >
              Try another service or status.
            </Empty>
          ) : (
            <Empty
              sketch="log"
              title="Nothing sent yet"
              action={<Button onClick={openIntegrations}>Open Integrations</Button>}
            >
              When a project sends its values to a service, each send shows here.
            </Empty>
          )
        }
      />
    </Page>
  );
}

function Waiting() {
  return (
    <>
      <WaitingPick label="Service" shows="Every service" />
      <WaitingPick label="Status" shows="Any status" />
    </>
  );
}
