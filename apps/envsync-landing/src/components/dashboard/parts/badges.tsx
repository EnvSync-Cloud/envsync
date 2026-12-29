import type { ReactNode } from "react";

import type { Tone } from "@/content/dashboard";
import { cx } from "@/lib/cx";

const BADGES: Record<Tone, string> = {
  plain: "bg-dash-hover text-dash-soft",
  good: "bg-dash-good-wash text-dash-good",
  warn: "bg-dash-warn-wash text-dash-warn",
  bad: "bg-dash-bad-wash text-dash-bad",
};

export const Badge = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <span
    className={cx(
      "inline-flex h-5 max-w-full flex-none items-center truncate rounded-mark px-2 text-[12px] tabular-nums",
      BADGES[tone],
    )}
  >
    {children}
  </span>
);

export const Letter = ({
  children,
  className = "size-5 rounded-mark text-[11px]",
}: {
  children: string;
  className?: string;
}) => (
  <span
    aria-hidden="true"
    className={cx("grid flex-none place-items-center bg-dash-press", className)}
  >
    {children[0].toUpperCase()}
  </span>
);
