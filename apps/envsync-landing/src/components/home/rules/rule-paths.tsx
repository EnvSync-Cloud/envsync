import { useState } from "react";

import { cx, flag } from "@/lib/cx";

const PATHS = [
  { path: "/v1/refunds", y: 28, open: true },
  { path: "/v1/payouts", y: 84, open: false },
  { path: "/v1/files", y: 140, open: false },
  { path: "/v1/balance", y: 196, open: false },
];

const branch = (y: number) => `M0 112H26C74 112 44 ${y} 92 ${y}H112`;

export function RulePaths() {
  const [at, setAt] = useState(0);
  return (
    <div className="paths min-h-0 mt-4 flex-1 text-[13px] relative">
      <div className="h-56 absolute inset-x-0 top-[50%] [translate:0_-50%]">
        <svg viewBox="0 0 270 224" aria-hidden="true">
          {PATHS.map(({ path, y }) => (
            <path key={path} d={branch(y)} />
          ))}
          <path
            key={at}
            className="paths-live"
            data-open={flag(PATHS[at].open)}
            d={branch(PATHS[at].y)}
            pathLength="1"
          />
        </svg>
        {PATHS.map(({ path, y, open }, index) => (
          <button
            key={path}
            type="button"
            style={{ top: y }}
            aria-pressed={index === at}
            onPointerEnter={() => setAt(index)}
            onFocus={() => setAt(index)}
            onClick={() => setAt(index)}
            className={cx(
              "group/path min-h-10 py-0 pr-6 pl-3 border border-draw rounded-control bg-surface text-muted cursor-pointer justify-between items-center -mt-5 transition-[border-color,color] duration-200 ease-[ease] flex absolute left-28 -right-3 aria-pressed:text-ink aria-pressed:border-mark",
              open && "aria-pressed:border-accent!",
            )}
          >
            <code className="text-[13px]">{path}</code>
            <span
              className={cx(
                "whitespace-nowrap opacity-0 [transition:opacity_0.2s,transform_0.25s_var(--ease-quint)] text-[13px] transform-[translate(-6px)] group-aria-pressed/path:transform-none group-aria-pressed/path:opacity-100 group-aria-pressed/path:[transition-delay:0.16s]",
                open && "text-accent-ink",
              )}
            >
              {open ? "key" : "no key"}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
