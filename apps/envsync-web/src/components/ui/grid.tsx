import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { cx } from "@/lib/cx";
import { useHotkey } from "@/lib/hotkeys";

import { Check } from "./check";
import { Icon } from "./icon";

export type GridColumn<T> = {
  id: string;
  label: ReactNode;
  /** A CSS grid track, such as `minmax(200px, 2fr)`. */
  width: string;
  align?: "end";
  /** Where the cell goes on a phone. Without it the cell is hidden there. */
  phone?: "title" | "meta" | "side";
  sort?: (a: T, b: T) => number;
  cell: (row: T) => ReactNode;
};

type GridProps<T> = {
  label: string;
  rows: readonly T[];
  id: (row: T) => string;
  columns: GridColumn<T>[];
  nameOf?: (row: T) => string;
  onOpen?: (row: T) => void;
  /** Rows can be ticked when both are given. */
  picked?: string[];
  onPicked?: (ids: string[]) => void;
  /** The row the side panel shows. */
  current?: string | null;
  onRowKey?: (event: KeyboardEvent, row: T) => void;
  empty?: ReactNode;
  head?: boolean;
  className?: string;
};

const PAGE = 80;
const CONTROLS =
  "input, textarea, select, [contenteditable], button, a, [role=checkbox], [role=menuitem], [role=dialog]";
const isControl = (target: EventTarget) => target instanceof Element && target.closest(CONTROLS) !== null;

export function Grid<T>(props: GridProps<T>) {
  const { label, rows, id, columns, nameOf, onOpen, picked = [], onPicked, current, onRowKey } = props;
  const [sort, setSort] = useState<{ id: string; down: boolean } | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [cursor, setCursor] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLDivElement>(null);

  const sorted = useMemo(() => {
    const compare = columns.find((column) => column.id === sort?.id)?.sort;
    if (!compare || !sort) return rows;
    return [...rows].sort((a, b) => (sort.down ? compare(b, a) : compare(a, b)));
  }, [rows, sort, columns]);
  const ids = useMemo(() => sorted.map(id), [sorted]);
  const at = current ?? cursor;
  const stop = at && ids.includes(at) ? at : ids[0];

  useEffect(() => {
    if (!more.current) return;
    const watcher = new IntersectionObserver(
      ([entry]) => entry?.isIntersecting && setShown((value) => value + PAGE),
      { rootMargin: "600px" },
    );
    watcher.observe(more.current);
    return () => watcher.disconnect();
  }, [shown, sorted.length]);

  const focusRow = (row: string) => {
    const element = root.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(row)}"]`);
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block: "nearest" });
  };
  useHotkey("j", () => stop && focusRow(stop), {
    when: () => !root.current?.contains(document.activeElement),
  });

  if (rows.length === 0) return <>{props.empty}</>;

  const toggle = (row: string) =>
    onPicked?.(picked.includes(row) ? picked.filter((one) => one !== row) : [...picked, row]);
  const open = (row: string) => {
    const found = sorted[ids.indexOf(row)];
    if (found !== undefined) onOpen?.(found);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const { key, target } = event;
    if (event.altKey || event.nativeEvent.isComposing) return;
    if ((target as Element).closest("input:not([type=checkbox]), textarea, [contenteditable]")) return;
    if (event.metaKey || event.ctrlKey) {
      if (key.toLowerCase() !== "a" || !onPicked) return;
      event.preventDefault();
      return onPicked([...ids]);
    }
    const from = cursor ? ids.indexOf(cursor) : -1;
    const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[key];
    let next: number | null = null;
    if (step) next = Math.min(ids.length - 1, Math.max(0, from + step));
    else if (key === "Home") next = 0;
    else if (key === "End") next = ids.length - 1;
    const row = next === null ? undefined : ids[next];
    if (next !== null && row) {
      event.preventDefault();
      if (event.shiftKey && onPicked && cursor) onPicked([...new Set([...picked, cursor, row])]);
      if (next > shown - 20) setShown(next + PAGE);
      setCursor(row);
      requestAnimationFrame(() => focusRow(row));
      return;
    }
    if (key === "Escape" && picked.length) {
      event.preventDefault();
      event.stopPropagation();
      return onPicked?.([]);
    }
    if (!cursor || isControl(target)) return;
    if (key === "Enter") {
      event.preventDefault();
      open(cursor);
    } else if ((key === "x" || key === " ") && onPicked) {
      event.preventDefault();
      toggle(cursor);
    } else {
      const found = sorted[ids.indexOf(cursor)];
      if (found !== undefined) onRowKey?.(event, found);
    }
  };
  const onClick = (event: MouseEvent, row: string) => {
    if (isControl(event.target) || window.getSelection()?.toString()) return;
    setCursor(row);
    open(row);
  };

  const track = `${onPicked ? "34px " : ""}${columns.map((column) => column.width).join(" ")}`;
  const all = picked.length === rows.length;
  return (
    <div
      ref={root}
      role="grid"
      className={cx("grid", props.className)}
      aria-label={label}
      aria-rowcount={rows.length}
      data-opens={onOpen ? "" : undefined}
      data-picking={picked.length ? "" : undefined}
      style={{ "--track": track } as CSSProperties}
      onKeyDown={onKeyDown}
    >
      {props.head !== false && (
        <div role="row" className="grid-head">
          {onPicked && (
            <span role="columnheader">
              <Check
                checked={all}
                mixed={!all && picked.length > 0}
                onChange={() => onPicked(all ? [] : [...ids])}
                label="Select all"
              />
            </span>
          )}
          {columns.map((column) => (
            <Heading key={column.id} column={column} sort={sort} onSort={setSort} />
          ))}
        </div>
      )}
      {sorted.slice(0, shown).map((row) => {
        const key = id(row);
        return (
          <div
            key={key}
            role="row"
            className="grid-row"
            data-row={key}
            data-on={at === key ? "" : undefined}
            aria-selected={picked.includes(key) ? true : undefined}
            tabIndex={stop === key ? 0 : -1}
            onFocus={() => setCursor(key)}
            onClick={(event) => onClick(event, key)}
          >
            {onPicked && (
              <span role="gridcell" className="grid-pick">
                <Check
                  checked={picked.includes(key)}
                  onChange={() => toggle(key)}
                  label={`Select ${nameOf?.(row) ?? key}`}
                />
              </span>
            )}
            {columns.map((column) => (
              <span
                key={column.id}
                role="gridcell"
                data-align={column.align}
                data-phone={column.phone ?? "hide"}
              >
                {column.cell(row)}
              </span>
            ))}
          </div>
        );
      })}
      {sorted.length > shown && <div ref={more} className="grid-more" aria-hidden="true" />}
    </div>
  );
}

type Sort = { id: string; down: boolean } | null;
type HeadingProps<T> = {
  column: GridColumn<T>;
  sort: Sort;
  onSort: (change: (sort: Sort) => Sort) => void;
};

function Heading<T>({ column, sort, onSort }: HeadingProps<T>) {
  const on = sort?.id === column.id;
  const order = sort?.down ? "descending" : "ascending";
  const next = (now: Sort): Sort => {
    if (now?.id !== column.id) return { id: column.id, down: false };
    return now.down ? null : { id: column.id, down: true };
  };
  return (
    <span role="columnheader" data-align={column.align} aria-sort={on ? order : undefined}>
      {column.sort ? (
        <button type="button" onClick={() => onSort(next)}>
          {column.label}
          <Icon name="Down" data-shown={on || undefined} data-up={!sort?.down || undefined} />
        </button>
      ) : (
        column.label || <span className="sr-only">{column.id === "acts" ? "Actions" : "Status"}</span>
      )}
    </span>
  );
}
