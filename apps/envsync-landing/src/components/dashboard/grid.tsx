import { type CSSProperties, type ReactNode, useState } from "react";

import { DashIcon } from "@/components/dashboard/icons";
import { cx } from "@/lib/cx";

export interface Column {
  name: string;
  /**
   * Where the cell goes when the window is narrow and each row becomes two
   * lines: the first line, the second one, the right side, or nowhere.
   */
  phone: "title" | "meta" | "side" | "hide";
  end?: boolean;
  unseen?: boolean;
  sorted?: boolean;
  /** How far the second line moves in, so it starts under the name and not under its icon. */
  indent?: number;
}

const PHONE = {
  title: "phone:col-(--first) phone:row-1",
  meta: "phone:col-(--first) phone:row-2 phone:justify-start phone:pl-(--indent) phone:text-[12px] phone:text-dash-soft",
  side: "phone:row-[1/span_2] phone:empty:hidden",
  hide: "phone:hidden",
};

const ROW =
  "grid grid-cols-(--track) items-center gap-x-4 border-b border-dash-line px-5 group-data-inset/grid:px-4";
const CELL = "flex min-w-0 items-center gap-2";

function Check({
  label,
  on,
  onChange,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-label={label}
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="relative inline-grid size-4 flex-none cursor-pointer place-items-center rounded-mark inset-ring inset-ring-dash-edge transition-colors duration-100 after:absolute after:-inset-2.5 aria-checked:bg-dash-text aria-checked:text-dash aria-checked:inset-ring-0"
    >
      {on && (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="size-3"
          fill="none"
          stroke="currentColor"
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 12.5L10 17.5L19 7.5" />
        </svg>
      )}
    </button>
  );
}

/** The dashboard's table. Cells are matched to columns by position. */
export function Grid({
  label,
  track,
  columns,
  rows,
  picks,
  inset,
}: {
  label: string;
  track: string;
  columns: Column[];
  rows: { id: string; cells: ReactNode[] }[];
  picks?: boolean;
  inset?: boolean;
}) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const all = rows.length > 0 && rows.every(({ id }) => picked.has(id));
  const last = columns.filter(({ phone }) => phone === "side").length;
  const style = {
    "--track": picks ? `34px ${track}` : track,
    "--first": picks ? 2 : 1,
    "--phone-track": [picks && "26px", "minmax(0,1fr)", ...Array(last).fill("auto")]
      .filter(Boolean)
      .join(" "),
  } as CSSProperties;

  return (
    <div
      role="table"
      aria-label={label}
      data-inset={inset ? "" : undefined}
      className="group/grid min-w-0"
      style={style}
    >
      <div
        role="row"
        className={cx(
          ROW,
          "min-h-8 text-[12px] text-dash-soft phone:hidden",
          inset ? "bg-dash-surface" : "sticky top-0 z-3 bg-dash",
        )}
      >
        {picks && (
          <span role="columnheader" className={CELL}>
            <Check
              label="Select all"
              on={all}
              onChange={(on) => setPicked(new Set(on ? rows.map(({ id }) => id) : []))}
            />
          </span>
        )}
        {columns.map(({ name, end, unseen, sorted }) => (
          <span key={name} role="columnheader" className={cx(CELL, end && "justify-end")}>
            <span className={unseen ? "sr-only" : "inline-flex items-center gap-0.5"}>
              {name}
              {sorted && <DashIcon name="down" className="size-[13px]" />}
            </span>
          </span>
        ))}
      </div>
      {rows.map(({ id, cells }) => (
        <div
          key={id}
          role="row"
          aria-selected={picks ? picked.has(id) : undefined}
          className={cx(
            ROW,
            "group/row min-h-(--row) py-1 transition-colors duration-100 hover:bg-dash-hover aria-selected:bg-dash-hover phone:min-h-14 phone:grid-cols-(--phone-track) phone:content-center phone:gap-x-3 phone:gap-y-0.5 phone:px-4 phone:py-2 [&_button]:-my-1",
            inset && "last:border-b-0",
          )}
        >
          {picks && (
            <span role="cell" className={cx(CELL, "phone:row-[1/span_2]")}>
              <Check
                label={`Select ${id}`}
                on={picked.has(id)}
                onChange={(on) => {
                  const next = new Set(picked);
                  if (on) next.add(id);
                  else next.delete(id);
                  setPicked(next);
                }}
              />
            </span>
          )}
          {columns.map(({ name, phone, end, indent }, index) => (
            <span
              key={name}
              role="cell"
              className={cx(CELL, end && "justify-end", PHONE[phone])}
              style={indent ? ({ "--indent": `${indent}px` } as CSSProperties) : undefined}
            >
              {cells[index]}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
