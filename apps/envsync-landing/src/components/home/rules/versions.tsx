import { type CSSProperties, useState } from "react";

import { cx, flag } from "@/lib/cx";

const VERSIONS = [
  { name: "v10", at: "9:05 AM" },
  { name: "v11", at: "10:20 AM" },
  { name: "v12", at: "11:42 AM" },
];

export function Versions() {
  const [current, setCurrent] = useState(2);
  return (
    <div className="min-h-0 mt-4 flex-1 text-[13px] relative">
      {VERSIONS.map(({ name, at }, index) => {
        const now = index === current;
        return (
          <button
            key={name}
            type="button"
            aria-pressed={now}
            aria-label={`${name}, ${at}${now ? ", current" : ". Go back to this version"}`}
            data-past={flag(index > current)}
            style={{ "--at": index } as CSSProperties}
            onClick={() => setCurrent(index)}
            className="bottom-0 left-[calc(24px_+_(2_-_var(--at))_*_12px)] right-[calc(24px_+_(2_-_var(--at))_*_12px)] h-[calc(212px_-_var(--at)_*_44px)] py-3 px-4 border border-draw rounded-[var(--radius-card)_var(--radius-card)_0_0] bg-surface text-left cursor-pointer [transition:transform_0.5s_var(--ease-quint),border-color_0.3s] border-b-0 flex-col items-stretch flex absolute data-past:transform-[translateY(calc((3_-_var(--at))_*_-14px_+_128px))] data-past:last:transform-[translateY(98px)] aria-pressed:border-accent"
          >
            <span className="mb-4 justify-between flex">
              <b className="font-medium">{name}</b>
              <i className={cx("not-italic", now ? "text-accent-ink" : "text-muted")}>
                {now ? "Current" : at}
              </i>
            </span>
            {[72, 54, 63].map((width, line) => (
              <s
                key={width}
                className="h-1.5 mt-3 rounded-full bg-draw flex-none block"
                style={{ width: `${width - ((index * 17 + line * 11) % 30)}%` }}
              />
            ))}
          </button>
        );
      })}
    </div>
  );
}
