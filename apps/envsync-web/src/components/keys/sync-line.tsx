import type { CSSProperties } from "react";

import type { Environment } from "@/data/session.functions";
import { timeAgo, useHydrated } from "@/lib/format";
import { cellInWords, type KeyRow } from "@/lib/keys";

type SyncLineProps = {
  row: KeyRow<Environment>;
  /** The environment the panel shows. */
  current?: string;
  onPick?: (env: Environment) => void;
  small?: boolean;
};

/** One key across the environments. Equal values are joined by a line. */
export function SyncLine({ row, current, onPick, small }: SyncLineProps) {
  const local = useHydrated();
  return (
    <span className="sync" data-small={small || undefined} style={{ "--n": row.cells.length } as CSSProperties}>
      {row.cells.map(({ env, item, group, joins }, index) => {
        const words = cellInWords(row, index);
        const look = {
          className: "sync-cell",
          "data-joins": joins || undefined,
          "data-next": row.cells[index + 1]?.joins || undefined,
          "data-current": current === env.id || undefined,
          "aria-label": words,
        };
        const text = item ? (item.value ?? timeAgo(item.at, local)) : "Missing";
        const face = (
          <>
            <i data-hole={!item || undefined} data-group={group ?? undefined} />
            {!small && (
              <span data-mono={item?.value !== undefined || undefined} suppressHydrationWarning>
                {text}
              </span>
            )}
          </>
        );
        if (!onPick) {
          return (
            <span key={env.id} role="img" {...look}>
              {face}
            </span>
          );
        }
        return (
          <button
            key={env.id}
            type="button"
            tabIndex={-1}
            title={item?.value === undefined ? words : `${words}: ${item.value}`}
            onClick={() => onPick(env)}
            {...look}
          >
            {face}
          </button>
        );
      })}
    </span>
  );
}
