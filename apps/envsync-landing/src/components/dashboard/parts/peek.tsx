import { useEffect, useState } from "react";

import { IconBtn } from "@/components/dashboard/parts/buttons";
import { CODE, CUT } from "@/components/dashboard/parts/styles";
import { MADE_UP_VALUE } from "@/content/dashboard";
import { cx } from "@/lib/cx";

const PEEK_MS = 15_000;

export function Peek({ of, small }: { of: string; small?: boolean }) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(false), PEEK_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-0.5">
      <code className={cx(CODE, CUT, !small && "relative -top-px")}>
        {shown ? (
          MADE_UP_VALUE
        ) : (
          <span role="img" aria-label="Hidden value" className="tracking-[0.08em] text-dash-soft">
            ••••••••••••
          </span>
        )}
      </code>
      <IconBtn
        icon="show"
        label={shown ? `Hide the value of ${of}` : `Show the value of ${of}`}
        aria-pressed={shown}
        onClick={() => setShown(!shown)}
        className={small ? "-my-0.5 size-6! phone:-my-3 phone:size-(--control)!" : ""}
      >
        {shown && (
          <svg
            viewBox="0 0 28 28"
            aria-hidden="true"
            className="pointer-events-none absolute inset-px size-[calc(100%-2px)] -rotate-90"
          >
            <circle
              cx="14"
              cy="14"
              r="12"
              pathLength={1}
              fill="none"
              stroke="var(--color-dash-good)"
              strokeWidth={1.5}
              strokeDasharray={1}
              data-peek-ring
              className="animate-[drain_15s_linear_forwards]"
            />
          </svg>
        )}
      </IconBtn>
    </span>
  );
}
