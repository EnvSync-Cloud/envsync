import { Grid } from "@/components/dashboard/grid";
import { Badge } from "@/components/dashboard/parts/badges";
import { ACTIONS, Env, More, Soft } from "@/components/dashboard/tables/cells";
import { ENVIRONMENTS } from "@/content/dashboard";

export const Environments = () => (
  <Grid
    label="Environments"
    track="minmax(180px,1.4fr) 90px 90px minmax(170px,1fr) 170px 34px"
    columns={[
      { name: "Name", phone: "title" },
      { name: "Variables", phone: "hide", end: true },
      { name: "Secrets", phone: "hide", end: true },
      { name: "Changes", phone: "meta", indent: 22 },
      { name: "Status", phone: "hide" },
      ACTIONS,
    ]}
    rows={ENVIRONMENTS.map(({ name, variables, secrets, changes, badge }) => ({
      id: name,
      cells: [
        <Env key="name" name={name} />,
        variables,
        secrets,
        <Soft key="changes">{changes}</Soft>,
        <Badge key="badge" tone={badge?.tone ?? "plain"}>
          {badge?.text ?? "Standard"}
        </Badge>,
        <More key="more" of={name} />,
      ],
    }))}
  />
);
