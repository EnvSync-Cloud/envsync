import { useState } from "react";

import { Grid } from "@/components/dashboard/grid";
import { Badge } from "@/components/dashboard/parts/badges";
import { Segments } from "@/components/dashboard/parts/controls";
import { Tools } from "@/components/dashboard/parts/layout";
import { ACTIONS, More, Soft, Two } from "@/components/dashboard/tables/cells";
import { MODEL_USE, PROVIDERS } from "@/content/dashboard";
import { sumBy } from "@/lib/spend";

const TABS = [
  { id: "providers", name: "Providers", count: PROVIDERS.length },
  { id: "usage", name: "Usage" },
];

const SPLITS = [
  { id: "model", name: "Model" },
  { id: "caller", name: "Caller" },
  { id: "project", name: "Project" },
] as const;

type Split = (typeof SPLITS)[number]["id"];

const dollars = (amount: number) => `$${amount.toFixed(2)}`;

const Bar = ({ part }: { part: number }) => (
  <i className="block h-1 w-full overflow-hidden rounded-full bg-dash-press">
    <i className="block h-full rounded-full bg-dash-soft" style={{ width: `${part * 100}%` }} />
  </i>
);

const Providers = () => (
  <Grid
    label="Providers"
    track="minmax(180px,1.3fr) minmax(110px,0.7fr) 150px 120px 100px 34px"
    columns={[
      { name: "Name", phone: "title" },
      { name: "Project", phone: "hide" },
      { name: "Spent today", phone: "meta" },
      { name: "Asks for a code", phone: "hide" },
      { name: "Status", phone: "side" },
      ACTIONS,
    ]}
    rows={PROVIDERS.map(({ name, models, project, today, limit, code, refused }) => ({
      id: name,
      cells: [
        <Two key="name" title={name} small={models} />,
        <Soft key="project">{project}</Soft>,
        <span key="today" className="grid w-full min-w-0 gap-1">
          <span className="tabular-nums">
            {dollars(today)}
            <span className="text-dash-soft"> of ${limit}</span>
          </span>
          <Bar part={today / limit} />
        </span>,
        <Soft key="code">{code}</Soft>,
        <Badge key="status" tone={refused ? "bad" : "good"}>
          {refused ? "Key refused" : "On"}
        </Badge>,
        <More key="more" of={name} />,
      ],
    }))}
  />
);

function Usage({ split }: { split: Split }) {
  const sums = sumBy(MODEL_USE, split);
  const total = sums.reduce((sum, { cost }) => sum + cost, 0);
  return (
    <Grid
      label="Usage in the last 14 days"
      track="minmax(180px,1fr) 110px minmax(150px,0.8fr)"
      columns={[
        { name: SPLITS.find(({ id }) => id === split)!.name, phone: "title" },
        { name: "Calls", phone: "meta" },
        { name: "Last 14 days", phone: "side" },
      ]}
      rows={sums.map(({ name, calls, cost }) => ({
        id: name,
        cells: [
          <span key="name" className="truncate">
            {name}
          </span>,
          <Soft key="calls">{calls.toLocaleString("en-US")}</Soft>,
          <span key="cost" className="grid w-full min-w-0 gap-1">
            <span className="tabular-nums">{dollars(cost)}</span>
            <Bar part={cost / total} />
          </span>,
        ],
      }))}
    />
  );
}

/** The model companies you use, what each may cost in a day, and where the money went. */
export function Gateway() {
  const [tab, setTab] = useState("providers");
  const [split, setSplit] = useState<Split>("model");
  return (
    <>
      <Tools>
        <Segments label="Show" items={TABS} value={tab} onChange={setTab} />
        {tab === "usage" && (
          <Segments
            label="Split by"
            items={[...SPLITS]}
            value={split}
            onChange={(next) => setSplit(next as Split)}
          />
        )}
      </Tools>
      {tab === "providers" ? <Providers /> : <Usage split={split} />}
    </>
  );
}
