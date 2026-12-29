import { Grid } from "@/components/dashboard/grid";
import type { ServiceName } from "@/components/dashboard/icon-paths";
import { ServiceMark } from "@/components/dashboard/icons";
import { Badge } from "@/components/dashboard/parts/badges";
import { Tools } from "@/components/dashboard/parts/layout";
import { ACTIONS, Env, FirstOnly, More, Soft, Two } from "@/components/dashboard/tables/cells";
import type { EnvName } from "@/content/dashboard";

const PLACES: {
  from: EnvName;
  to: string;
  service: ServiceName;
  where: string;
  what: string;
  sends: string;
  last: string;
}[] = [
  {
    from: "Production",
    to: "kettle-shop",
    service: "Vercel",
    where: "Production",
    what: "Secrets and variables",
    sends: "On every change",
    last: "2 days ago",
  },
  {
    from: "Staging",
    to: "kettle-shop",
    service: "Vercel",
    where: "Preview",
    what: "Secrets and variables",
    sends: "On every change",
    last: "22 min ago",
  },
  {
    from: "Staging",
    to: "kettle/storefront",
    service: "GitHub",
    where: "staging",
    what: "Secrets",
    sends: "When you say so",
    last: "3 hr ago",
  },
];

export const Integrations = () => (
  <>
    <Tools>
      <FirstOnly
        items={[
          { id: "places", name: "Places" },
          { id: "sends", name: "Sends", count: 4 },
        ]}
      />
    </Tools>
    <Grid
      label="Places"
      track="minmax(120px,0.8fr) minmax(200px,1.6fr) 150px 130px 130px 34px"
      columns={[
        { name: "From", phone: "meta" },
        { name: "To", phone: "title" },
        { name: "What", phone: "hide" },
        { name: "Sends", phone: "hide" },
        { name: "Last send", phone: "side" },
        ACTIONS,
      ]}
      rows={PLACES.map(({ from, to, service, where, what, sends, last }) => ({
        id: to + where,
        cells: [
          <Env key="from" name={from} />,
          <span key="to" className="flex min-w-0 items-center gap-2">
            <ServiceMark name={service} />
            <Two title={to} small={`${service}, ${where}`} />
          </span>,
          <Soft key="what">{what}</Soft>,
          <Soft key="sends">{sends}</Soft>,
          <Badge key="last" tone="good">
            {last}
          </Badge>,
          <More key="more" of={`${to}, ${where}`} />,
        ],
      }))}
    />
  </>
);
