import { useId } from "react";

import { RING_PATH } from "@/components/drawings/logo";
import { cx, flag } from "@/lib/cx";

export type Mood = "type" | "wait" | "ask" | "glad" | "tricked";

export function Agent({
  mood,
  paper,
  watches,
  className,
}: {
  mood: Mood;
  /** Shows a sheet with a key drawn on it: the agent holds a secret. */
  paper?: boolean;
  /** What it looks towards while something is on its way. */
  watches?: string;
  className?: string;
}) {
  const glow = useId();
  return (
    <svg
      viewBox="0 0 240 176"
      className={cx("bot", className)}
      data-mood={mood}
      data-watches={watches}
      aria-hidden="true"
    >
      <radialGradient id={glow}>
        <stop offset="0" stopColor="var(--color-accent)" stopOpacity=".34" />
        <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0" />
      </radialGradient>
      <ellipse fill={`url(#${glow})`} cx="120" cy="112" rx="98" ry="70" />
      <g className="bot-body">
        <g className="bot-antenna">
          <path d="M120 36C120 26 122 20 128 14" />
          <circle cx="130" cy="11" r="6" />
        </g>
        <path className="bot-skin" d="M78 150V76a42 42 0 0 1 84 0V150Z" />
        <g className="bot-eyes">
          <g className="bot-open">
            <rect x="100" y="66" width="9" height="17" rx="4.5" />
            <rect x="131" y="66" width="9" height="17" rx="4.5" />
          </g>
          <path className="bot-smile" d="M97 78q7.5-9 15 0M128 78q7.5-9 15 0" />
          <g className="bot-dizzy">
            <circle cx="104.5" cy="74.5" r="7" pathLength="10" />
            <circle cx="135.5" cy="74.5" r="7" pathLength="10" />
          </g>
        </g>
        <path className="bot-mouth" d="M115 93q5 4 10 0" />
      </g>
      <g className="bot-paper" data-there={flag(paper)}>
        <path d="M182 112h22l8 8v28h-30z" />
        <circle cx="191" cy="133" r="3.6" />
        <path d="M194.6 133h11M202 133v4" />
      </g>
      <g className="bot-keys">
        <path d="M172 96h13" />
        <path d="M190 88h9" />
        <path d="M178 78h16" />
      </g>
      <path className="bot-desk" d="M14 151H226" />
      <g className="bot-laptop">
        <rect x="82" y="102" width="76" height="49" rx="7" />
        <g transform="translate(108 114.5) scale(.75)">
          <path d={RING_PATH} />
          <circle cx="16" cy="16" r="4.1" />
        </g>
      </g>
      <circle className="bot-hand" cx="74" cy="143" r="9.5" />
      <g className="bot-arm">
        <path d="M160 118Q176 112 178 92" />
        <circle className="bot-hand" cx="166" cy="143" r="9.5" />
        <circle className="bot-raised" cx="178" cy="88" r="9.5" />
      </g>
    </svg>
  );
}

export function Bubble({ says, className }: { says: string; className?: string }) {
  return (
    <p
      className={cx(
        "max-w-58 py-3 px-4 rounded-card bg-ink text-ground text-left flex-none leading-[1.35] relative max-md:py-2 max-md:px-3 max-md:min-h-9.5 max-md:text-[14px] after:content-[''] after:rounded-mark after:bg-[inherit] after:w-3 after:h-3 after:absolute after:-bottom-[5px] after:left-[calc(50%_-_6px)] after:[rotate:45deg]",
        className,
      )}
    >
      <span key={says} className="relative z-1 block animate-[say_0.22s_var(--ease-quint)]">
        {says}
      </span>
    </p>
  );
}
