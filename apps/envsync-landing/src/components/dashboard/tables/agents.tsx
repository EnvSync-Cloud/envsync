import { useState } from "react";

import { AccessGroup } from "@/components/dashboard/access-group";
import { AgentRequests } from "@/components/dashboard/agent-requests";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Grid } from "@/components/dashboard/grid";
import { DashIcon } from "@/components/dashboard/icons";
import { Badge } from "@/components/dashboard/parts/badges";
import { Segments } from "@/components/dashboard/parts/controls";
import { Tools } from "@/components/dashboard/parts/layout";
import { CUT } from "@/components/dashboard/parts/styles";
import { Code, Env, Soft, Two } from "@/components/dashboard/tables/cells";
import { ACCESS_GROUPS, AGENT_ASKS, AGENT_LIST, AGENT_USES } from "@/content/dashboard";

const Groups = ({ back, onOpen }: { back?: string; onOpen: (name: string) => void }) => (
  <Grid
    label="Access Groups"
    track="minmax(180px,1.4fr) minmax(160px,1fr) minmax(170px,1fr) 110px"
    columns={[
      { name: "Name", phone: "title" },
      { name: "Connectors", phone: "meta" },
      { name: "Project", phone: "hide" },
      { name: "Running now", phone: "side" },
    ]}
    rows={ACCESS_GROUPS.map(({ name, connectors, project, environment, running }) => ({
      id: name,
      cells: [
        <button
          key="name"
          type="button"
          // The button that was pressed is gone after going back, so focus returns to its row.
          autoFocus={back === name}
          onClick={() => onOpen(name)}
          className="flex min-h-(--control) min-w-0 cursor-pointer items-center gap-2 rounded-control text-left font-medium underline-offset-4 hover:underline"
        >
          <DashIcon name="people" className="size-4 text-dash-soft" />
          <span className={CUT}>{name}</span>
        </button>,
        <Soft key="connectors">{connectors.map((one) => one.name).join(", ")}</Soft>,
        project && environment ? (
          <span key="project" className="flex min-w-0 items-center gap-2">
            <span className={CUT}>{project}</span>
            <Env name={environment} />
          </span>
        ) : (
          <Soft key="project">None yet</Soft>
        ),
        <Badge key="running" tone={running.length ? "good" : "plain"}>
          {running.length || "None"}
        </Badge>,
      ],
    }))}
  />
);

const Identities = () => (
  <Grid
    label="Agents"
    track="minmax(190px,1.4fr) 110px 110px 130px 110px 80px"
    columns={[
      { name: "Name", phone: "title" },
      { name: "Type", phone: "meta" },
      { name: "Can use", phone: "hide" },
      { name: "Each sign-in lasts", phone: "hide" },
      { name: "Last used", phone: "hide" },
      { name: "Status", phone: "side" },
    ]}
    rows={AGENT_LIST.map(({ name, machine, uses, lasts, last, off }) => ({
      id: name,
      cells: [
        <span key="name" className="flex min-w-0 items-center gap-2">
          <DashIcon name={machine ? "cli" : "agent"} />
          <span className={CUT}>{name}</span>
        </span>,
        <Soft key="type">{machine ? "Build machine" : "Agent"}</Soft>,
        <Soft key="uses">{uses}</Soft>,
        <Soft key="lasts">{lasts}</Soft>,
        <Soft key="last">{last}</Soft>,
        <Badge key="status" tone={off ? "bad" : "good"}>
          {off ? "Revoked" : "Active"}
        </Badge>,
      ],
    }))}
  />
);

const Uses = () => (
  <Grid
    label="Agent activity"
    track="90px minmax(180px,1fr) minmax(170px,1fr) minmax(170px,1fr) 90px"
    columns={[
      { name: "Time", phone: "hide" },
      { name: "Agent", phone: "meta" },
      { name: "Secret", phone: "title" },
      { name: "Why", phone: "hide" },
      { name: "Decision", phone: "side" },
    ]}
    rows={AGENT_USES.map(({ ago, agent, secret, project, environment, why, refused }) => ({
      id: `${agent} ${ago}`,
      cells: [
        <Soft key="time">{ago}</Soft>,
        <span key="agent" className={CUT}>
          {agent}
        </span>,
        <Two key="secret" title={<Code>{secret}</Code>} small={`${project}, ${environment}`} />,
        <Soft key="why">{why}</Soft>,
        <Badge key="decision" tone={refused ? "bad" : "good"}>
          {refused ? "Refused" : "Allowed"}
        </Badge>,
      ],
    }))}
  />
);

/** What agents may use, what they ask for, who they are, and what each one did. */
export function Agents() {
  const { statuses } = useDashboard();
  const [tab, setTab] = useState("groups");
  const [open, setOpen] = useState<string>();
  const [back, setBack] = useState<string>();
  const group = ACCESS_GROUPS.find(({ name }) => name === open);

  if (group) {
    return (
      <AccessGroup
        group={group}
        onBack={() => {
          setBack(group.name);
          setOpen(undefined);
        }}
      />
    );
  }

  return (
    <>
      <Tools>
        <Segments
          label="Show"
          items={[
            { id: "groups", name: "Groups", count: ACCESS_GROUPS.length },
            {
              id: "requests",
              name: "Requests",
              count: AGENT_ASKS.filter(({ id }) => statuses[id] === "pending").length,
            },
            { id: "agents", name: "Agents", count: AGENT_LIST.length },
            { id: "activity", name: "Agent activity" },
          ]}
          value={tab}
          onChange={(next) => {
            setBack(undefined);
            setTab(next);
          }}
        />
      </Tools>
      {tab === "groups" && <Groups back={back} onOpen={setOpen} />}
      {tab === "requests" && <AgentRequests />}
      {tab === "agents" && <Identities />}
      {tab === "activity" && <Uses />}
    </>
  );
}
