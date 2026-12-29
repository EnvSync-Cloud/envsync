import { type ReactNode, useEffect, useRef } from "react";

import { useDashboard } from "@/components/dashboard/dashboard-context";
import type { DashIconName } from "@/components/dashboard/icon-paths";
import { DashIcon } from "@/components/dashboard/icons";
import { Keys } from "@/components/dashboard/parts/buttons";
import { FOCUS, SMALL } from "@/components/dashboard/parts/styles";
import { cx } from "@/lib/cx";

export interface Segment {
  id: string;
  name: string;
  count?: number;
  icon?: DashIconName;
}

export function Segments({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: Segment[];
  value: string;
  onChange: (id: string) => void;
}) {
  const mark = useRef<HTMLSpanElement>(null);
  const from = useRef<DOMRect>(undefined);

  useEffect(() => {
    const was = from.current;
    from.current = undefined;
    if (!was || !mark.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const now = mark.current.getBoundingClientRect();
    mark.current.animate(
      [
        { left: `${was.left - now.left}px`, width: `${was.width}px` },
        { left: 0, width: `${now.width}px` },
      ],
      { duration: 200, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
    );
  }, [value]);

  return (
    <div
      role="group"
      aria-label={label}
      className="relative isolate inline-flex h-(--control) max-w-full flex-none overflow-x-auto rounded-control bg-dash-surface p-0.5 inset-ring inset-ring-dash-line-strong [scrollbar-width:none]"
    >
      {items.map(({ id, name, count, icon }) => (
        <button
          key={id}
          type="button"
          aria-pressed={id === value}
          onClick={() => {
            if (id === value) return;
            from.current = mark.current?.getBoundingClientRect();
            onChange(id);
          }}
          className="relative inline-flex flex-[1_0_auto] cursor-pointer items-center justify-center gap-1 rounded-mark px-3 whitespace-nowrap text-dash-soft transition-colors duration-120 focus-visible:-outline-offset-2 aria-pressed:font-medium aria-pressed:text-dash-text"
        >
          {id === value && (
            <span
              ref={mark}
              aria-hidden="true"
              className="absolute inset-y-0 left-0 -z-1 w-full rounded-mark bg-dash-press"
            />
          )}
          {icon && <DashIcon name={icon} className="size-[15px]" />}
          {name}
          {count !== undefined && <span className={`${SMALL} font-normal`}>{count}</span>}
        </button>
      ))}
    </div>
  );
}

/** A closed menu. The demo shows what is picked, the product opens the list. */
export function Pick({
  label,
  bare,
  className,
  children,
}: {
  label: string;
  bare?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const { later } = useDashboard();
  return (
    <button
      type="button"
      aria-label={label}
      onClick={later}
      className={cx(
        "inline-flex h-(--control) max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-control whitespace-nowrap transition-[box-shadow,background-color] duration-120",
        FOCUS,
        bare
          ? "pr-1 pl-2 hover:bg-dash-hover"
          : "bg-dash-surface pr-2 pl-3 inset-ring inset-ring-dash-edge hover:inset-ring-dash-soft",
        className,
      )}
    >
      {children}
      <DashIcon name="switch" className="ml-auto size-4 text-dash-soft" />
    </button>
  );
}

export function Search({
  label,
  value,
  onChange,
  className = "w-55 flex-[0_1_auto] phone:w-auto phone:flex-[1_1_100%]",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <label
      className={cx(
        "flex h-(--control) min-w-30 items-center gap-2 rounded-control bg-dash-surface px-2 text-dash-soft inset-ring inset-ring-dash-edge focus-within:inset-ring-2 focus-within:inset-ring-focus",
        className,
      )}
    >
      <DashIcon name="search" className="size-[15px]" />
      <input
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={label}
        aria-label={label}
        spellCheck={false}
        autoComplete="off"
        className="h-full min-w-0 flex-1 bg-transparent text-dash-text outline-none placeholder:text-dash-soft phone:text-[16px]"
      />
      <Keys label="/" />
    </label>
  );
}

export function Switch({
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
      role="switch"
      aria-label={label}
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="group/switch relative h-4.5 w-7.5 flex-none cursor-pointer rounded-full bg-dash-edge transition-colors duration-140 aria-checked:bg-dash-good"
    >
      <span className="absolute top-0.5 left-0.5 size-3.5 rounded-full bg-[light-dark(#fff,#f1f0ee)] transition-[translate] duration-180 ease-settle group-aria-checked/switch:translate-x-3 group-aria-checked/switch:bg-[light-dark(#fff,#0a0a0a)]" />
    </button>
  );
}
