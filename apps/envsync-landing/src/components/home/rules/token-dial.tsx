import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";

import { flag } from "@/lib/cx";

const LASTS = 15;

const LATEST = 28;

const JUMPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowUp: 1,
  ArrowLeft: -1,
  ArrowDown: -1,
  PageUp: 5,
  PageDown: -5,
  Home: -LATEST,
  End: LATEST,
};

export function TokenDial() {
  const [minute, setMinute] = useState(4);
  const face = useRef<SVGSVGElement>(null);
  const left = LASTS - minute;
  const words = left > 0 ? `${left} min left` : "Refused";

  const point = (event: PointerEvent) => {
    if (!face.current || (event.pointerType !== "mouse" && !event.buttons)) return;
    const box = face.current.getBoundingClientRect();
    const angle = Math.atan2(
      event.clientY - (box.top + box.height / 2),
      event.clientX - (box.left + box.width / 2),
    );
    // Only the top half of the dial shows. The last quarter turn reads as "before the start".
    const at = ((angle + Math.PI) / (Math.PI * 2)) * 60;
    setMinute(Math.round(at > 45 ? 0 : Math.min(LATEST, at)));
  };
  const jump = (event: KeyboardEvent) => {
    const by = JUMPS[event.key];
    if (!by) return;
    event.preventDefault();
    setMinute((now) => Math.min(LATEST, Math.max(0, now + by)));
  };

  return (
    <div
      className="dial min-h-0 mt-4 flex-1 text-[13px] relative"
      role="slider"
      tabIndex={0}
      aria-label="Minutes since the token was issued"
      aria-valuemin={0}
      aria-valuemax={LATEST}
      aria-valuenow={minute}
      aria-valuetext={`${minute} minutes in. ${words}.`}
      data-over={flag(left <= 0)}
      onKeyDown={jump}
      onPointerDown={point}
      onPointerMove={point}
    >
      <svg ref={face} viewBox="0 0 320 320" aria-hidden="true">
        {Array.from({ length: 60 }, (_, at) => (
          <line
            key={at}
            x1="160"
            y1="8"
            x2="160"
            y2={at % 5 ? 24 : 34}
            transform={`rotate(${at * 6 - 90} 160 160)`}
            data-lit={flag(at < LASTS && at >= minute)}
            data-near={flag(Math.abs(at - minute) < 2)}
          />
        ))}
        <circle cx="160" cy="160" r="112" />
        <path
          className="dial-hand"
          d="M160 64V46"
          style={{ transform: `rotate(${minute * 6 - 90}deg)` }}
        />
      </svg>
      <p aria-hidden="true">{words}</p>
    </div>
  );
}
