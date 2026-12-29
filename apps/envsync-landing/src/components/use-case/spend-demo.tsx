import { type CSSProperties, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";

import { Pills } from "@/components/ui/tabs";
import { type DayKind, spendingFor, STEPS, stopStep, timeOf } from "@/lib/spend";

const HEIGHT = 300;
const PAD = { top: 18, right: 12, bottom: 28, left: 44 };
const LIMIT = { min: 10, max: 100, step: 5 };
const TIP_WIDTH = 158;
const HOURS = ["00:00", "06:00", "12:00", "18:00", "24:00"];

const dollars = (amount: number) => `$${Math.round(amount)}`;
type Point = [step: number, amount: number];

export function SpendDemo() {
  const [day, setDay] = useState<DayKind>("loop");
  const [limit, setLimit] = useState(40);
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(720);
  const plot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!plot.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, []);

  const totals = useMemo(() => spendingFor(day), [day]);
  const stop = stopStep(totals, limit);
  const total = totals[STEPS];
  const top = day === "loop" ? 200 : 60;

  const x = (step: number) => PAD.left + (step / STEPS) * (width - PAD.left - PAD.right);
  const y = (amount: number) =>
    HEIGHT - PAD.bottom - (amount / top) * (HEIGHT - PAD.top - PAD.bottom);
  const line = (points: Point[]) =>
    points
      .map(([step, amount], at) => `${at ? "L" : "M"}${x(step).toFixed(1)} ${y(amount).toFixed(1)}`)
      .join("");
  const points = totals.map((amount, step): Point => [step, amount]);
  const corner: Point[] = stop === null ? [] : [[stop, limit]];
  const held = [
    ...points.filter(([step]) => stop === null || step < stop),
    ...corner,
    ...(stop === null ? [] : [[STEPS, limit] as Point]),
  ];
  const free = [...corner, ...points.filter(([step]) => stop !== null && step > stop)];

  const point = (event: PointerEvent<HTMLDivElement>) => {
    const at = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const step = Math.round(((at - PAD.left) / (width - PAD.left - PAD.right)) * STEPS);
    setHover(Math.min(STEPS, Math.max(0, step)));
  };
  const narrow = width < 500;

  return (
    <div>
      <div className="justify-between items-start gap-y-4 gap-x-8 flex-wrap flex">
        <p
          role="status"
          className="flex-[320px] min-h-15.5 max-md:[flex-basis:100%] max-md:min-h-25"
        >
          <b className="font-display font-medium text-[clamp(21px,2.1vw,26px)]/[1.2] tracking-[-0.022em] block">
            {stop === null
              ? `The day ends at ${dollars(total)}, under your limit.`
              : `Calls stop at ${timeOf(stop)}, with ${dollars(limit)} spent.`}
          </b>
          <span className="mt-1 text-muted text-[16px] block">
            {stop === null
              ? "Nothing is held back."
              : `Without a limit, the day would have cost ${dollars(total)}.`}
          </span>
        </p>
        <Pills
          label="Kind of day"
          value={day}
          onChange={setDay}
          options={[
            ["normal", "A normal day"],
            ["loop", "A loop at 14:00"],
          ]}
        />
      </div>

      <div
        className="spend-plot mt-4 touch-pan-y relative"
        ref={plot}
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={() => setHover(null)}
      >
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`Spending over one day with a limit of ${dollars(limit)}. ${
            stop === null
              ? "The limit is never reached."
              : `The limit is reached at ${timeOf(stop)}.`
          }`}
        >
          {[0, top / 2, top].map((amount) => (
            <g key={amount}>
              <line
                className="spend-grid"
                x1={PAD.left}
                x2={width - PAD.right}
                y1={y(amount)}
                y2={y(amount)}
              />
              <text x={PAD.left - 10} y={y(amount) + 4} textAnchor="end">
                {dollars(amount)}
              </text>
            </g>
          ))}
          {HOURS.map((hour, at) => (
            <text
              key={hour}
              x={x(at * 12)}
              y={HEIGHT - 6}
              textAnchor={at === 0 ? "start" : at === HOURS.length - 1 ? "end" : "middle"}
            >
              {hour}
            </text>
          ))}
          <line
            className="spend-cap"
            x1={PAD.left}
            x2={width - PAD.right}
            y1={y(limit)}
            y2={y(limit)}
          />
          <text className="spend-name" x={PAD.left + 8} y={y(limit) - 8}>
            Your limit, {dollars(limit)}
          </text>
          {stop !== null && (
            <>
              <path className="spend-free" d={line(free)} />
              <text
                className="spend-name"
                x={x(STEPS) - 6}
                y={y(total) + (narrow ? -8 : 26)}
                textAnchor="end"
                dx={narrow ? 0 : -78}
              >
                Without it
              </text>
            </>
          )}
          <path className="spend-held" d={line(held)} />
          {stop !== null && <circle className="spend-stop" cx={x(stop)} cy={y(limit)} r="5.5" />}
          {hover !== null && (
            <>
              <line
                className="spend-hair"
                x1={x(hover)}
                x2={x(hover)}
                y1={PAD.top}
                y2={HEIGHT - PAD.bottom}
              />
              <circle
                className="spend-dot"
                cx={x(hover)}
                cy={y(Math.min(totals[hover], limit))}
                r="4.5"
              />
            </>
          )}
        </svg>
        {hover !== null && (
          <p
            className="w-39.5 py-2 px-3 border border-draw rounded-control bg-surface pointer-events-none text-[14px] leading-[1.5] absolute top-1"
            style={{ left: Math.min(width - TIP_WIDTH, Math.max(0, x(hover) - 74)) }}
          >
            <b className="font-medium">{timeOf(hover)}</b>
            <span className="text-muted justify-between flex">
              With the limit{" "}
              <i className="text-ink not-italic">{dollars(Math.min(totals[hover], limit))}</i>
            </span>
            {stop !== null && hover >= stop && (
              <span className="text-muted justify-between flex">
                Without it <i className="text-ink not-italic">{dollars(totals[hover])}</i>
              </span>
            )}
          </p>
        )}
      </div>

      <label className="items-center gap-4 mt-4 py-2 px-6 border border-draw rounded-card bg-surface [--slider-ground:var(--color-surface)] flex max-md:gap-3 max-md:py-2 max-md:px-4">
        <span className="whitespace-nowrap font-medium">Daily limit</span>
        <input
          type="range"
          {...LIMIT}
          value={limit}
          aria-valuetext={dollars(limit)}
          style={{ "--at": (limit - LIMIT.min) / (LIMIT.max - LIMIT.min) } as CSSProperties}
          onChange={(event) => setLimit(Number(event.target.value))}
        />
        <b className="text-right min-w-13 font-display font-medium text-[22px]/[1] tabular-nums">
          {dollars(limit)}
        </b>
      </label>
      <p className="mt-3 text-muted text-[14px]">Example figures.</p>
    </div>
  );
}
