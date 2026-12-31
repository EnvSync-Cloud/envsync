import { Button } from "@/components/ui/button";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Icon } from "@/components/ui/icon";
import { Badge, Time } from "@/components/ui/marks";
import { Panel } from "@/components/ui/page";
import { Empty, Facts } from "@/components/ui/states";
import type { Agent, Use } from "@/data/agents.functions";

import type { Allowing } from "./agent-forms";
import { MAY, usePlaceWords } from "./agent-words";
import { Place } from "./place";

/** A refusal that one more place in the agent's list would have turned into a yes. */
function canAllow({ allowed, agent, project, env, action }: Use, agents: Agent[]) {
  const found = agents.find((one) => one.id === agent);
  if (allowed || !project || !found || found.status === "revoked") return false;
  return !found.rules.some(
    (rule) =>
      rule.project === project && (!rule.env || rule.env === env) && rule.path === "/" && rule.action === action,
  );
}

type Props = {
  uses: Use[];
  /** Whether the search or the filter can be why nothing shows. */
  filtered: boolean;
  onClear: () => void;
  agents: Agent[];
  names: Record<string, string>;
  open: string | undefined;
  onOpen: (id: string) => void;
  onAllow: (asked: Allowing) => void;
};

export function UseList({ uses, filtered, onClear, agents, names, open, onOpen, onAllow }: Props) {
  const nameOf = ({ agent }: Use) => names[agent] ?? "A deleted agent";
  const columns: GridColumn<Use>[] = [
    {
      id: "ok",
      label: "",
      width: "30px",
      phone: "side",
      cell: ({ allowed }) => {
        const words = allowed ? "Allowed" : "Refused";
        return (
          <span className={allowed ? "dim" : "bad-text"} title={words}>
            <Icon name={allowed ? "Approved" : "Denied"} aria-hidden={false} role="img" aria-label={words} />
          </span>
        );
      },
    },
    {
      id: "key",
      label: "Key",
      width: "minmax(170px, 1.1fr)",
      phone: "title",
      cell: ({ key, action }) => (
        <span className="two">
          <code title={key}>{key}</code>
          <small>{MAY[action]}</small>
        </span>
      ),
    },
    {
      id: "who",
      label: "Agent",
      width: "minmax(140px, 1fr)",
      phone: "meta",
      cell: (use) => <span className="cut dim">{nameOf(use)}</span>,
    },
    {
      id: "where",
      label: "Where",
      width: "minmax(150px, 1fr)",
      cell: ({ project, env }) => <Place project={project} env={env} />,
    },
    {
      id: "why",
      label: "Why",
      width: "minmax(130px, 1fr)",
      cell: ({ why }) => (
        <span className="cut dim" title={why}>
          {why}
        </span>
      ),
    },
    {
      id: "at",
      label: "When",
      width: "90px",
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
      cell: (use) =>
        canAllow(use, agents) && (
          <Button aria-label={`Allow ${nameOf(use)} to use ${use.key}`} onClick={() => onAllow(use)}>
            Allow
          </Button>
        ),
    },
  ];
  return (
    <Grid
      label="What agents did"
      rows={uses}
      id={(use) => use.id}
      nameOf={(use) => use.key}
      columns={columns}
      current={open}
      onOpen={(use) => onOpen(use.id)}
      empty={
        filtered ? (
          <Empty icon="Search" title="Nothing matches" action={<Button onClick={onClear}>Clear the filters</Button>} />
        ) : (
          <Empty sketch="log" title="Nothing has happened yet">
            Every time an agent asks for a key, it shows here with the answer it got.
          </Empty>
        )
      }
    />
  );
}

type PanelProps = Pick<Props, "agents" | "names" | "onAllow"> & { use: Use; onClose: () => void };

export function UsePanel({ use, agents, names, onAllow, onClose }: PanelProps) {
  const placeWords = usePlaceWords();
  const { key, allowed, why, agent, project, env, action, at } = use;
  return (
    <Panel open onClose={onClose} name={key} title={<code>{key}</code>}>
      <div className="panel-part">
        <Facts
          facts={[
            ["Answer", <Badge tone={allowed ? "good" : "bad"}>{allowed ? "Allowed" : "Refused"}</Badge>],
            ["Why", why],
            ["Agent", names[agent] ?? "A deleted agent"],
            ["Where", project ? placeWords(project, env) : "It didn't say"],
            ["Wanted to", MAY[action]],
            ["Key", <code className="wrap">{key}</code>],
            ["When", <Time at={at} />],
          ]}
        />
        {canAllow(use, agents) && <Button onClick={() => onAllow(use)}>Allow this from now on</Button>}
      </div>
    </Panel>
  );
}
