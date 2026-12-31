import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { AgentMark } from "@/components/brand/service-mark";
import { AgentAppPanel, AppStatus } from "@/components/mcp/agent-app-panel";
import { ConnectAgent } from "@/components/mcp/connect-agent";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/check";
import { useAsk } from "@/components/ui/dialog";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Page } from "@/components/ui/page";
import { Segments } from "@/components/ui/pick";
import { Empty } from "@/components/ui/states";
import { WaitingTabs } from "@/components/ui/waiting-tools";
import { type AgentApp, decideAgentApp, loadAgentApps, setAgentSignUp } from "@/data/mcp.functions";
import { accessOf } from "@/lib/access";
import { useAccess, useAct, useShell } from "@/lib/use-shell";

const NONE = { apps: [], joining: false, address: "" };

export const Route = createFileRoute("/_app/mcp")({
  staticData: { title: "MCP Agents", waiting: () => <WaitingTabs options={[{ value: "all", label: "Every app" }, { value: "pending", label: "Waiting" }]} /> },
  loader: async ({ parentMatchPromise }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    return can.edit && can.has("mcp_server") ? loadAgentApps() : NONE;
  },
  component: McpAgents,
});

const ORDER = { pending: 0, approved: 1, revoked: 2 };

function McpAgents() {
  const { apps, joining, address } = Route.useLoaderData();
  const { role } = useShell();
  const can = useAccess();
  const act = useAct();
  const [show, setShow] = useState<"all" | "pending">("all");
  const [open, setOpen] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [ask, question] = useAsk();

  const decides = can.admin || role.name === "Manager";
  const waiting = apps.filter((app) => app.status === "pending");
  const rows = (show === "pending" ? waiting : apps).toSorted((a, b) => ORDER[a.status] - ORDER[b.status]);

  const decide = (app: AgentApp, allow: boolean, done: string) =>
    act(() => decideAgentApp({ data: { id: app.id, allow } }), { done });
  const revoke = (app: AgentApp) =>
    ask({
      title: `Revoke ${app.name}?`,
      body: "Every call it makes is refused from now on. This cannot be undone.",
      action: "Revoke",
      run: async () => (await decide(app, false, `${app.name} is revoked`)) !== false,
    });

  const answers = (app: AgentApp) => (
    <span className="two-btn">
      <Button aria-label={`Turn away ${app.name}`} onClick={() => decide(app, false, `${app.name} was turned away`)}>
        Turn away
      </Button>
      <Button aria-label={`Approve ${app.name}`} onClick={() => decide(app, true, `${app.name} can work now`)}>
        Approve
      </Button>
    </span>
  );
  const answering = (app: AgentApp) => decides && app.status === "pending";

  const columns: GridColumn<AgentApp>[] = [
    {
      id: "app",
      label: "App",
      width: "minmax(130px, 1.2fr)",
      phone: "title",
      cell: (app) => (
        <>
          <AgentMark name={app.name} />
          <span className="cut">{app.name}</span>
        </>
      ),
    },
    {
      id: "id",
      label: "Client ID",
      width: "minmax(80px, 1.2fr)",
      cell: (app) => (
        <code className="cut dim" title={app.clientId}>
          {app.clientId}
        </code>
      ),
    },
    {
      id: "status",
      label: "Status",
      width: "180px",
      align: "end",
      phone: "side",
      cell: (app) => (answering(app) ? answers(app) : <AppStatus status={app.status} />),
    },
  ];

  const current = apps.find((app) => app.id === open);
  return (
    <Page
      title="MCP Agents"
      allowed={can.edit && can.has("mcp_server")}
      needs={can.edit ? "MCP agents aren't part of your plan." : "Agent apps are for people who can edit."}
      actions={
        <Button look="main" icon="Link" onClick={() => setConnecting(true)}>
          Connect an agent
        </Button>
      }
      tools={
        apps.length > 0 && (
          <Segments
            label="Show"
            value={show}
            onPick={setShow}
            options={[
              { value: "all", label: "Every app", count: apps.length },
              { value: "pending", label: "Waiting", count: waiting.length },
            ]}
          />
        )
      }
      side={
        <AgentAppPanel
          app={current}
          onClose={() => setOpen(null)}
          actions={
            current &&
            (answering(current)
              ? answers(current)
              : decides &&
                current.status === "approved" && <Button onClick={() => revoke(current)}>Revoke</Button>)
          }
        />
      }
    >
      <div className="strip">
        <div className="lines">
          <div className="line-choice">
            <Choice
              as="switch"
              checked={joining}
              disabled={!decides}
              onChange={(on) =>
                act(() => setAgentSignUp({ data: on }), {
                  done: on ? "Agent apps can ask to join" : "New agent apps are turned away",
                })
              }
              label="Let agent apps ask to join"
              hint="An app can ask. It gets nothing until an admin says yes here."
            />
          </div>
        </div>
      </div>
      <Grid
        label="Agent apps"
        className="tokens"
        rows={rows}
        id={(app) => app.id}
        nameOf={(app) => app.name}
        columns={columns}
        current={open}
        onOpen={(app) => setOpen(app.id)}
        empty={
          apps.length > 0 ? (
            <Empty
              icon="Approved"
              title="Nobody is waiting"
              action={<Button onClick={() => setShow("all")}>See every app</Button>}
            />
          ) : (
            <Empty
              sketch="requests"
              title="No agent apps yet"
              action={
                <Button icon="Link" onClick={() => setConnecting(true)}>
                  Connect the first one
                </Button>
              }
            >
              When someone connects Claude Code, Cursor or another app, it waits here for an admin.
            </Empty>
          )
        }
      />
      <ConnectAgent open={connecting} onClose={() => setConnecting(false)} address={address} joining={joining} />
      {question}
    </Page>
  );
}
