import { Icon } from "@/components/ui/icon";
import { Avatar, Time } from "@/components/ui/marks";
import type { Colleague } from "@/data/projects.functions";
import type { Snapshot } from "@/data/recovery.functions";
import { count } from "@/lib/format";

type SnapshotListProps = {
  snapshots: Snapshot[];
  people: Colleague[];
  picked: string;
  current: string | undefined;
  onPick: (id: string) => void;
  /** Missing when there is nothing older. */
  onMore?: () => void;
  busy: boolean;
};

export function SnapshotList({ snapshots, people, picked, current, onPick, onMore, busy }: SnapshotListProps) {
  return (
    <ol className="snapshots" aria-label="Snapshots">
      {snapshots.map((snapshot) => {
        const by = people.find((person) => person.id === snapshot.by);
        return (
          <li key={snapshot.id}>
            <button type="button" aria-pressed={snapshot.id === picked} onClick={() => onPick(snapshot.id)}>
              <Avatar name={by?.name} picture={by?.picture} size="small" />
              <span className="two">
                <span title={snapshot.message}>{snapshot.message}</span>
                <small>
                  {by?.name ?? "Someone who left"}, {count(snapshot.changes, "change")}
                </small>
              </span>
              <small>{snapshot.id === current ? "Current" : <Time at={snapshot.at} />}</small>
            </button>
          </li>
        );
      })}
      {onMore && (
        <li>
          <button type="button" aria-busy={busy || undefined} onClick={onMore}>
            <Icon name="Down" />
            <span className="dim">{busy ? "Loading…" : "Show older snapshots"}</span>
          </button>
        </li>
      )}
    </ol>
  );
}
