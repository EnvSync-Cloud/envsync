import { Button } from "@/components/ui/button";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Icon } from "@/components/ui/icon";
import { Badge, Time } from "@/components/ui/marks";
import { Empty } from "@/components/ui/states";
import type { Agent } from "@/data/agents.functions";

import { STATE } from "./agent-words";
import { Place } from "./place";

type Props = {
  agents: Agent[];
  lastUsed: Map<string, string>;
  open: string | undefined;
  onOpen: (id: string) => void;
  onAdd: () => void;
};

export function AgentList({ agents, lastUsed, open, onOpen, onAdd }: Props) {
  const usedAt = ({ id }: Agent) => lastUsed.get(id) ?? "";
  const columns: GridColumn<Agent>[] = [
    {
      id: "name",
      label: "Agent",
      width: "minmax(200px, 1.3fr)",
      phone: "title",
      sort: (a, b) => a.name.localeCompare(b.name),
      cell: ({ name, kind, keyHint }) => (
        <>
          <Icon name={kind === "agent" ? "Agent" : "CLI"} />
          <span className="two">
            <span title={name}>{name}</span>
            <small>
              {kind === "agent" ? "Agent" : "Build machine"}, key {keyHint}
            </small>
          </span>
        </>
      ),
    },
    {
      id: "rules",
      label: "Can use",
      width: "minmax(190px, 1.2fr)",
      phone: "meta",
      cell: ({ status, rules: [first, ...rest] }) => {
        if (status === "revoked") return <span className="dim">Nothing</span>;
        if (!first) return <span className="warn-text">Nothing yet</span>;
        return (
          <>
            <Place project={first.project} env={first.env} />
            {rest.length > 0 && <small className="dim more">+{rest.length}</small>}
          </>
        );
      },
    },
    {
      id: "used",
      label: "Last used",
      width: "110px",
      sort: (a, b) => usedAt(b).localeCompare(usedAt(a)),
      cell: (agent) => (
        <span className="dim">
          <Time at={usedAt(agent) || null} />
        </span>
      ),
    },
    {
      id: "state",
      label: "Status",
      width: "110px",
      align: "end",
      phone: "side",
      cell: ({ status }) => <Badge tone={STATE[status][0]}>{STATE[status][1]}</Badge>,
    },
  ];
  return (
    <Grid
      label="Agents"
      className="tokens"
      rows={agents}
      id={(agent) => agent.id}
      nameOf={(agent) => agent.name}
      columns={columns}
      current={open}
      onOpen={(agent) => onOpen(agent.id)}
      empty={
        <Empty
          sketch="keys"
          title="No agents yet"
          action={
            <Button look="main" icon="Plus" onClick={onAdd}>
              Add agent
            </Button>
          }
        >
          Give each agent or build machine its own way in. It gets only what you allow, for a few minutes at a time.
        </Empty>
      }
    />
  );
}
