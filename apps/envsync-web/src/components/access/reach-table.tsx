import { Grid } from "@/components/ui/grid";
import { Badge, Person } from "@/components/ui/marks";
import type { ProjectAccess } from "@/data/access.functions";
import { useProject } from "@/lib/use-shell";

import { levelName, type Reach } from "./grants";

function LevelBadge({ level, sources }: Reach) {
  if (level) return <Badge tone={level === "admin" ? "good" : "plain"}>{levelName(level)}</Badge>;
  if (sources.length) return <Badge tone="warn">Only a part</Badge>;
  return <span className="dim">No access</span>;
}

export function ReachTable({ people, reach }: ProjectAccess) {
  const { environments } = useProject();
  const personOf = (row: Reach) => people.find((one) => one.id === row.id);
  const environment = (id: string) => environments.find((one) => one.id === id)?.name;
  return (
    <Grid
      label="Who can get in"
      rows={reach}
      id={(row) => row.id}
      nameOf={(row) => personOf(row)?.name ?? "Someone who left"}
      columns={[
        {
          id: "who",
          label: "Person",
          width: "minmax(180px, 1.2fr)",
          phone: "title",
          cell: (row) => <Person user={personOf(row)} />,
        },
        { id: "level", label: "Access", width: "140px", phone: "side", cell: LevelBadge },
        {
          id: "from",
          label: "Comes from",
          width: "minmax(200px, 1.6fr)",
          phone: "meta",
          cell: ({ sources }) => (
            <span className="sources dim">
              {sources.length
                ? sources.map(({ from, level, env }, index) => (
                    <span key={index}>
                      {from}: {levelName(level)}
                      {env && `, only ${environment(env)}`}
                    </span>
                  ))
                : "Their role doesn't include projects"}
            </span>
          ),
        },
      ]}
    />
  );
}
