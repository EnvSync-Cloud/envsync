import { Grid } from "@/components/dashboard/grid";
import { Badge } from "@/components/dashboard/parts/badges";
import { ACTIONS, Code, Env, More, Soft } from "@/components/dashboard/tables/cells";
import type { EnvName, Tone } from "@/content/dashboard";

const ROTATIONS: {
  key: string;
  env: EnvName;
  by: string;
  every: string;
  next: string;
  last: string;
  tone: Tone;
}[] = [
  {
    key: "S3_SECRET_KEY",
    env: "Staging",
    by: "AWS access key",
    every: "Every 90 days",
    next: "in 1 day",
    last: "Failed",
    tone: "bad",
  },
  {
    key: "DATABASE_URL",
    env: "Production",
    by: "PostgreSQL",
    every: "Every 30 days",
    next: "in 21 days",
    last: "9 days ago",
    tone: "good",
  },
];

export const Rotation = () => (
  <Grid
    label="Rotations"
    track="minmax(190px,1.4fr) minmax(130px,0.8fr) 130px 120px 100px 110px 34px"
    columns={[
      { name: "Secret", phone: "title" },
      { name: "Environment", phone: "meta" },
      { name: "Made by", phone: "hide" },
      { name: "How often", phone: "hide" },
      { name: "Next", phone: "hide" },
      { name: "Last time", phone: "side" },
      ACTIONS,
    ]}
    rows={ROTATIONS.map(({ key, env, by, every, next, last, tone }) => ({
      id: key,
      cells: [
        <Code key="key">{key}</Code>,
        <Env key="env" name={env} />,
        <Soft key="by">{by}</Soft>,
        <Soft key="every">{every}</Soft>,
        <Soft key="next">{next}</Soft>,
        <Badge key="last" tone={tone}>
          {last}
        </Badge>,
        <More key="more" of={key} />,
      ],
    }))}
  />
);
