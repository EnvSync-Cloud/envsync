import type { ReactNode } from "react";

import type { Column } from "@/components/dashboard/grid";
import { EnvMark } from "@/components/dashboard/icons";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { IconBtn } from "@/components/dashboard/parts/buttons";
import { type Segment, Segments } from "@/components/dashboard/parts/controls";
import { CODE, CUT, SMALL } from "@/components/dashboard/parts/styles";
import type { EnvName } from "@/content/dashboard";

export const Soft = ({ children }: { children: ReactNode }) => (
  <span className={`${CUT} text-dash-soft tabular-nums`}>{children}</span>
);

/** The mono face sits a touch low next to the sans, so it moves up a pixel. */
export const Code = ({ children, soft }: { children: ReactNode; soft?: boolean }) => (
  <code className={`${CODE} ${CUT} relative -top-px ${soft ? "text-dash-soft" : ""}`}>
    {children}
  </code>
);

export const Env = ({ name }: { name: EnvName }) => (
  <span className="inline-flex min-w-0 items-center gap-2">
    <EnvMark env={name} />
    <span className={CUT}>{name}</span>
  </span>
);

export const Two = ({ title, small }: { title: ReactNode; small: string }) => (
  <span className="grid min-w-0">
    <span className="truncate">{title}</span>
    <span className={`${SMALL} truncate`}>{small}</span>
  </span>
);

export function More({ of, faint }: { of: string; faint?: boolean }) {
  const { later } = useDashboard();
  return (
    <IconBtn
      icon="more"
      label={`More for ${of}`}
      onClick={later}
      className={
        faint
          ? "opacity-60 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100"
          : ""
      }
    />
  );
}

export const ACTIONS: Column = { name: "Actions", phone: "side", end: true, unseen: true };

/** Choices whose other screens are only in the product keep the first one picked. */
export function FirstOnly({ items, label = "Show" }: { items: Segment[]; label?: string }) {
  const { later } = useDashboard();
  return <Segments label={label} items={items} value={items[0].id} onChange={later} />;
}
