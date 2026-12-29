import { Grid } from "@/components/dashboard/grid";
import type { ServiceName } from "@/components/dashboard/icon-paths";
import { ServiceMark } from "@/components/dashboard/icons";
import { Badge } from "@/components/dashboard/parts/badges";
import { PageNote, Tools } from "@/components/dashboard/parts/layout";
import { ACTIONS, Code, More, Soft, Two } from "@/components/dashboard/tables/cells";

export const Workloads = () => (
  <>
    <Tools>
      <PageNote>
        For build servers and clusters. They prove who they are, so there is no key to store.
      </PageNote>
    </Tools>
    <Grid
      label="Keyless sign-in"
      track="minmax(190px,1.2fr) minmax(180px,1.5fr) minmax(120px,0.8fr) 100px 60px 34px"
      columns={[
        { name: "Name", phone: "title" },
        { name: "Who gets in", phone: "meta" },
        { name: "Acts as", phone: "hide" },
        { name: "Last used", phone: "hide" },
        { name: "Status", phone: "side" },
        ACTIONS,
      ]}
      rows={(
        [
          {
            name: "GitHub deploys",
            service: "GitHub Actions",
            who: "repo:kettle/storefront:ref:refs/heads/main",
            as: "invoice-checks",
            last: "22 min ago",
          },
          {
            name: "Cluster in Mumbai",
            service: "Kubernetes",
            who: "system:serviceaccount:billing:api",
            last: "Never",
          },
        ] satisfies {
          name: string;
          service: ServiceName;
          who: string;
          as?: string;
          last: string;
        }[]
      ).map(({ name, service, who, as, last }) => ({
        id: name,
        cells: [
          <span key="name" className="flex min-w-0 items-center gap-2">
            <ServiceMark name={service} />
            <Two title={name} small={service} />
          </span>,
          <Code key="who" soft>
            {who}
          </Code>,
          as ? <Soft key="as">{as}</Soft> : <span className="text-dash-warn">Nobody yet</span>,
          <Soft key="last">{last}</Soft>,
          <Badge key="status" tone={as ? "good" : "plain"}>
            {as ? "On" : "Off"}
          </Badge>,
          <More key="more" of={name} />,
        ],
      }))}
    />
  </>
);
