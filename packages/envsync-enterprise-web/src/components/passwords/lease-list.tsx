import { Button } from "@shell/components/ui/button";
import { Grid } from "@shell/components/ui/grid";
import { Badge, Person, Time } from "@shell/components/ui/marks";
import { Empty } from "@shell/components/ui/states";
import type { Colleague } from "@shell/data/projects.functions";

import { type Database, isRunning, type Lease, leaseState } from "./databases";

type LeaseListProps = {
  leases: Lease[];
  databases: Database[];
  people: Colleague[];
  canEnd: (lease: Lease) => boolean;
  onEnd: (lease: Lease) => void;
};

/** Who got a temporary password, for which database and until when. */
export function LeaseList({ leases, databases, people, canEnd, onEnd }: LeaseListProps) {
  return (
    <Grid
      label="Handed out"
      rows={leases}
      id={({ id }) => id}
      columns={[
        {
          id: "for",
          label: "For",
          width: "minmax(160px, 1.1fr)",
          phone: "title",
          cell: ({ who }) => <Person user={people.find(({ id }) => id === who)} />,
        },
        {
          id: "db",
          label: "Database",
          width: "minmax(150px, 1.1fr)",
          phone: "meta",
          cell: ({ databaseId }) => (
            <span className="cut dim">{databases.find(({ id }) => id === databaseId)?.name}</span>
          ),
        },
        {
          id: "at",
          label: "Given",
          width: "110px",
          cell: ({ at }) => (
            <span className="dim">
              <Time at={at} />
            </span>
          ),
        },
        {
          id: "state",
          label: "Status",
          width: "120px",
          phone: "side",
          cell: (lease) => <Badge tone={isRunning(lease) ? "good" : "plain"}>{leaseState(lease)}</Badge>,
        },
        {
          id: "acts",
          label: "",
          width: "70px",
          align: "end",
          phone: "side",
          cell: (lease) =>
            isRunning(lease) &&
            canEnd(lease) && (
              <Button look="ghost" onClick={() => onEnd(lease)}>
                End
              </Button>
            ),
        },
      ]}
      empty={
        <Empty sketch="log" title="Nobody has one right now">
          Each password shows here with who has it and when it stops.
        </Empty>
      }
    />
  );
}
