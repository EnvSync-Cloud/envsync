import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { Button, IconButton } from "@/components/ui/button";
import { useAsk } from "@/components/ui/dialog";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Badge, Time } from "@/components/ui/marks";
import { Page } from "@/components/ui/page";
import { Segments } from "@/components/ui/pick";
import { Empty } from "@/components/ui/states";
import { WaitingTabs } from "@/components/ui/waiting-tools";
import { approveDevice, type Device, loadDevices, signOutDevice } from "@/data/account.functions";
import { accessOf } from "@/lib/access";
import { copy } from "@/lib/copy";
import { COMMAND_LINE_APPROVAL } from "@/lib/feature-switches";
import { useAccess, useAct } from "@/lib/use-shell";

const SIGN_IN = "envsync auth login";

export const Route = createFileRoute("/_app/settings/command-line")({
  staticData: { title: "Command Line", waiting: () => <WaitingTabs options={[{ value: "waiting", label: "Waiting" }, { value: "all", label: "Every computer" }]} /> },
  loader: async ({ parentMatchPromise }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    return can.edit ? loadDevices() : null;
  },
  component: function CommandLinePage() {
    const data = Route.useLoaderData();
    if (!data) return <Page title="Command Line" allowed={false} />;
    return data.approval ? (
      <Computers computers={data.devices.filter((device) => device.commandLine)} />
    ) : (
      <ApprovalOff />
    );
  },
});

function ApprovalOff() {
  const { admin } = useAccess();
  const navigate = useNavigate();
  const { icon, name, about } = COMMAND_LINE_APPROVAL;
  return (
    <Page title="Command Line">
      <Empty
        icon={icon}
        title={`${name} is off`}
        action={admin && <Button onClick={() => navigate({ to: "/settings/features" })}>Open Features</Button>}
      >
        {about}. {admin ? "Turn it on for everyone in the settings." : "Ask an admin to turn it on."}
      </Empty>
    </Page>
  );
}

function Computers({ computers }: { computers: Device[] }) {
  const act = useAct();
  const [ask, question] = useAsk();
  const waiting = computers.filter((computer) => computer.waiting);
  const [tab, setTab] = useState<"waiting" | "all">(waiting.length ? "waiting" : "all");

  const refuse = ({ id, name }: Device) =>
    act(() => signOutDevice({ data: id }), { done: `${name} was refused` });
  const approve = ({ id, name }: Device) =>
    act(() => approveDevice({ data: id }), { done: `${name} can be used now` });
  const revoke = ({ id, name }: Device) =>
    ask({
      title: `Revoke ${name}?`,
      body: "The command line on that computer stops working right away. You can ask again.",
      action: "Revoke",
      run: async () => (await act(() => signOutDevice({ data: id }), { done: `${name} is revoked` })) !== false,
    });

  const columns: GridColumn<Device>[] = [
    {
      id: "device",
      label: "Computer",
      width: "minmax(130px, 1fr)",
      phone: "title",
      cell: (computer) => (
        <code className="cut" title={computer.name}>
          {computer.name}
        </code>
      ),
    },
    {
      id: "at",
      label: "Asked",
      width: "110px",
      phone: "meta",
      cell: (computer) => (
        <span className="dim">
          <Time at={computer.firstSeen} />
        </span>
      ),
    },
    {
      id: "state",
      label: "Status",
      width: "90px",
      phone: "side",
      cell: (computer) => (
        <Badge tone={computer.waiting ? "warn" : "good"}>{computer.waiting ? "Waiting" : "Approved"}</Badge>
      ),
    },
    {
      id: "acts",
      label: "",
      width: "170px",
      align: "end",
      phone: "side",
      cell: (computer) =>
        computer.waiting ? (
          <span className="two-btn">
            <Button aria-label={`Refuse ${computer.name}`} onClick={() => refuse(computer)}>
              Refuse
            </Button>
            <Button aria-label={`Approve ${computer.name}`} onClick={() => approve(computer)}>
              Approve
            </Button>
          </span>
        ) : (
          <Button look="ghost" aria-label={`Revoke ${computer.name}`} onClick={() => revoke(computer)}>
            Revoke
          </Button>
        ),
    },
  ];

  const nobody = tab === "waiting" && computers.length > 0;
  return (
    <Page
      title="Command Line"
      count={computers.length}
      note="These are your own computers."
      tools={
        computers.length > 0 && (
          <Segments
            label="Show"
            value={tab}
            onPick={setTab}
            options={[
              { value: "waiting", label: "Waiting", count: waiting.length },
              { value: "all", label: "Every computer" },
            ]}
          />
        )
      }
    >
      <Grid
        label="Computers"
        className="tokens"
        rows={tab === "waiting" ? waiting : computers}
        id={(computer) => computer.id}
        nameOf={(computer) => computer.name}
        columns={columns}
        empty={
          <Empty
            sketch="keys"
            title={nobody ? "Nobody is waiting" : "No computers yet"}
            action={
              !nobody && (
                <div className="value-box command">
                  <code>{SIGN_IN}</code>
                  <IconButton icon="Copy" label="Copy the command" onClick={() => copy(SIGN_IN, "Command")} />
                </div>
              )
            }
          >
            {nobody
              ? "New computers show here when you sign in from the command line."
              : "Run this in a terminal on your computer. It shows here for approval."}
          </Empty>
        }
      />
      {question}
    </Page>
  );
}
