import { type CSSProperties, type KeyboardEvent, type PointerEvent, useRef, useState } from "react";

export type Moment = { value: string; label: string };

type RewindProps = {
  label: string;
  /** From the oldest to the newest, and at least two. */
  moments: Moment[];
  value: string;
  onPick: (value: string) => void;
  ends: [start: string, end: string];
};

const STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowUp: 1,
  PageUp: 1,
  ArrowLeft: -1,
  ArrowDown: -1,
  PageDown: -1,
  Home: -Infinity,
  End: Infinity,
};

/** A slider over moments. Dragging only looks, and letting go picks. */
export function Rewind({ label, moments, value, onPick, ends }: RewindProps) {
  const [looking, setLooking] = useState<number | null>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const last = moments.length - 1;
  const picked = Math.max(0, moments.findIndex((moment) => moment.value === value));
  const shown = Math.min(looking ?? picked, last);
  const within = (index: number) => Math.min(last, Math.max(0, index));

  const look = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    setLooking(within(Math.round(((event.clientX - left) / width) * last)));
  };
  const pick = () => {
    if (looking === null) return;
    setLooking(null);
    const moment = moments[shown];
    if (moment && moment.value !== value) onPick(moment.value);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && looking !== null) {
      event.preventDefault();
      return setLooking(null);
    }
    const step = STEPS[event.key];
    if (!step || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    setLooking(within(shown + step));
  };

  return (
    <div className="rewind">
      <div
        className="rewind-track"
        style={{ "--at": shown / last } as CSSProperties}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          thumb.current?.focus({ preventScroll: true });
          look(event);
        }}
        onPointerMove={(event) => event.currentTarget.hasPointerCapture(event.pointerId) && look(event)}
        onPointerUp={pick}
        onPointerCancel={() => setLooking(null)}
        onKeyUp={pick}
      >
        <span className="rewind-line" />
        {moments.map((moment, index) => (
          <i
            key={moment.value}
            data-on={index === shown || undefined}
            style={{ left: `${(index / last) * 100}%` }}
            aria-hidden="true"
          />
        ))}
        <div
          ref={thumb}
          className="rewind-thumb"
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={last}
          aria-valuenow={shown}
          aria-valuetext={moments[shown]?.label}
          onKeyDown={onKeyDown}
          onBlur={() => setLooking(null)}
        />
      </div>
      <div className="rewind-ends" aria-hidden="true">
        <span suppressHydrationWarning>{ends[0]}</span>
        <span>{moments[shown]?.label}</span>
        <span suppressHydrationWarning>{ends[1]}</span>
      </div>
    </div>
  );
}
