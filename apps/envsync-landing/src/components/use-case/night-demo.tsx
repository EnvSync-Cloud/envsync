import { type CSSProperties, useEffect, useRef, useState } from "react";

import { button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { ringPath } from "@/components/drawings/rings";
import { cx, flag } from "@/lib/cx";

const TOKEN_MINUTES = 15;
const LENGTH = 20;
const MS_PER_MINUTE = 450;

const EVENTS = [
  { at: 0, text: "Signs in as nightly-report", note: "Gets a token for 15 minutes", ok: true },
  { at: 2, text: "Reads /reports/DATABASE_URL", note: "Allowed by its rule", ok: true },
  {
    at: 6,
    text: "Asks for /billing/STRIPE_KEY",
    note: "Refused. No rule for that folder",
    ok: false,
  },
  { at: 10, text: "Reads /reports/MAILER_TOKEN", note: "Allowed by its rule", ok: true },
  {
    at: 17,
    text: "Someone tries the old token",
    note: "Refused. It ran out at 02:15",
    ok: false,
  },
];

const clock = (minute: number) => `02:${String(Math.floor(minute)).padStart(2, "0")}`;

export function NightDemo() {
  const [minute, setMinute] = useState(8);
  const [playing, setPlaying] = useState(false);
  const from = useRef(0);

  useEffect(() => {
    if (!playing) return;
    const start = performance.now() - from.current * MS_PER_MINUTE;
    let frame = requestAnimationFrame(function tick(now) {
      const at = Math.min(LENGTH, (now - start) / MS_PER_MINUTE);
      setMinute(at);
      if (at < LENGTH) frame = requestAnimationFrame(tick);
      else setPlaying(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const left = Math.max(0, TOKEN_MINUTES - minute);
  const words = left > 0 ? `${Math.ceil(left)} min left` : "Ran out";
  const ended = minute >= LENGTH;

  return (
    <div className="gap-8 grid-cols-[340px_minmax(0,1fr)] items-center grid max-lg:gap-6 max-lg:grid-cols-[220px_minmax(0,1fr)] max-md:grid-cols-1">
      <div
        className="night-token place-items-center grid relative max-md:w-[min(230px,70vw)] max-md:my-0 max-md:mx-auto"
        data-over={flag(left <= 0)}
      >
        <svg
          viewBox="0 0 200 200"
          aria-hidden="true"
          className="fill-none stroke-[9px] [stroke-linecap:round] w-full"
        >
          <path className="night-track" d={ringPath(86)} />
          <path
            className="night-left"
            d={ringPath(86)}
            pathLength="1"
            style={{ strokeDasharray: `${left / TOKEN_MINUTES} 2` }}
          />
          <path className="night-track" d={ringPath(64)} />
        </svg>
        <p className="text-center grid absolute">
          <span className="text-muted text-[15px]">Token</span>
          <b
            className={cx(
              "font-display font-medium text-[25px]/[1.2] tracking-[-0.022em] tabular-nums max-md:text-[21px]",
              left <= 0 && "text-danger",
            )}
          >
            {words}
          </b>
        </p>
      </div>
      <div className="border border-draw rounded-card bg-surface [--slider-ground:var(--color-surface)] px-6 pt-3 pb-4 max-md:px-4 max-md:pt-1 max-md:pb-3">
        <ol>
          {EVENTS.map(({ at, text, note, ok }) => (
            <li
              key={at}
              data-there={flag(minute >= at)}
              className="gap-y-0 gap-x-3 py-3 px-0 border-b border-b-draw opacity-50 grid-cols-[52px_20px_minmax(0,1fr)] items-start transition-opacity duration-300 ease-[ease] grid data-there:opacity-100"
            >
              <time className="font-mono font-normal text-[14px]/[24px] text-muted">
                {clock(at)}
              </time>
              <Icon
                name={ok ? "Check" : "Close"}
                className={`mt-0.5 size-[19px] ${ok ? "text-accent-ink" : "text-danger"}`}
              />
              <p className="justify-between gap-y-0 gap-x-4 flex-wrap text-[16px] flex">
                <b className="font-medium">{text}</b>
                <span className="text-muted">{note}</span>
              </p>
            </li>
          ))}
        </ol>
        <div className="items-center gap-5 pt-4 flex max-md:items-stretch max-md:gap-1 max-md:flex-col">
          <button
            type="button"
            className={button("main", "md", "min-w-32")}
            onClick={() => {
              from.current = ended ? 0 : minute;
              setPlaying(!playing);
            }}
          >
            {playing ? "Pause" : ended ? "Run it again" : "Run the job"}
          </button>
          <label className="items-center gap-4 flex-1 flex">
            <span className="font-mono font-normal text-[15px]/[1]">{clock(minute)}</span>
            <input
              type="range"
              min={0}
              max={LENGTH}
              step={1}
              value={Math.floor(minute)}
              aria-label="Time in the job"
              aria-valuetext={`${clock(minute)}. Token: ${words}.`}
              style={{ "--at": minute / LENGTH } as CSSProperties}
              onChange={(event) => {
                setPlaying(false);
                setMinute(Number(event.target.value));
              }}
            />
          </label>
        </div>
      </div>
    </div>
  );
}
