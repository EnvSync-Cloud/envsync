import { Grid } from "@/components/dashboard/grid";
import { Badge } from "@/components/dashboard/parts/badges";
import { Tools } from "@/components/dashboard/parts/layout";
import { ACTIONS, FirstOnly, More, Soft, Two } from "@/components/dashboard/tables/cells";

const GATEWAYS: {
  name: string;
  models: string;
  project: string;
  spent: number;
  limit?: number;
  code: string;
  refused?: boolean;
}[] = [
  {
    name: "Shop assistant",
    models: "Anthropic, Large, Small",
    project: "storefront",
    spent: 40.18,
    limit: 80,
    code: "No",
  },
  {
    name: "Finance checks",
    models: "OpenAI, Reasoning",
    project: "billing-api",
    spent: 6.66,
    limit: 40,
    code: "Yes",
  },
  {
    name: "Trial key",
    models: "OpenAI, Trial",
    project: "Every project",
    spent: 0,
    code: "No",
    refused: true,
  },
];

export const Gateway = () => (
  <>
    <Tools>
      <FirstOnly
        items={[
          { id: "gateways", name: "Gateways", count: 3 },
          { id: "usage", name: "Usage" },
          { id: "addresses", name: "Allowed addresses", count: 3 },
        ]}
      />
    </Tools>
    <Grid
      label="Gateways"
      track="minmax(180px,1.3fr) minmax(110px,0.7fr) 150px 120px 100px 34px"
      columns={[
        { name: "Name", phone: "title" },
        { name: "Project", phone: "hide" },
        { name: "Last 14 days", phone: "meta" },
        { name: "Asks for a code", phone: "hide" },
        { name: "Status", phone: "side" },
        ACTIONS,
      ]}
      rows={GATEWAYS.map(({ name, models, project, spent, limit, code, refused }) => ({
        id: name,
        cells: [
          <Two key="name" title={name} small={models} />,
          <Soft key="project">{project}</Soft>,
          <span key="spent" className="grid w-full min-w-0 gap-1">
            <span className="tabular-nums">
              ${spent.toFixed(2)}
              {limit && <span className="text-dash-soft"> of ${limit}</span>}
            </span>
            {limit && (
              <i className="block h-1 w-full overflow-hidden rounded-full bg-dash-press">
                <i
                  className="block h-full rounded-full bg-dash-soft"
                  style={{ width: `${(spent / limit) * 100}%` }}
                />
              </i>
            )}
          </span>,
          <Soft key="code">{code}</Soft>,
          <Badge key="status" tone={refused ? "bad" : "good"}>
            {refused ? "Key refused" : "On"}
          </Badge>,
          <More key="more" of={name} />,
        ],
      }))}
    />
  </>
);
