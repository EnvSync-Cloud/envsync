import { Grid } from "@/components/dashboard/grid";
import { DashIcon } from "@/components/dashboard/icons";
import { Badge } from "@/components/dashboard/parts/badges";
import { Tools } from "@/components/dashboard/parts/layout";
import { CUT } from "@/components/dashboard/parts/styles";
import { FirstOnly, Soft } from "@/components/dashboard/tables/cells";

const AGENTS: {
  name: string;
  machine?: boolean;
  uses: string;
  lasts: string;
  last: string;
  off?: boolean;
}[] = [
  { name: "claude-on-ravis-laptop", uses: "2 places", lasts: "15 minutes", last: "4 min ago" },
  { name: "support-helper", uses: "1 place", lasts: "30 minutes", last: "2 hr ago" },
  {
    name: "invoice-checks",
    machine: true,
    uses: "1 place",
    lasts: "10 minutes",
    last: "26 min ago",
  },
  { name: "old-migration-agent", uses: "Nothing", lasts: "15 minutes", last: "Nov 26", off: true },
];

export const Agents = () => (
  <>
    <Tools>
      <FirstOnly
        items={[
          { id: "agents", name: "Agents", count: 4 },
          { id: "rules", name: "Rules", count: 4 },
          { id: "log", name: "What they did" },
          { id: "asking", name: "Asking to join", count: 1 },
          { id: "references", name: "References", count: 2 },
        ]}
      />
    </Tools>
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
      rows={AGENTS.map(({ name, machine, uses, lasts, last, off }) => ({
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
  </>
);
