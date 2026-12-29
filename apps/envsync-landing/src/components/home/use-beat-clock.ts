import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";

import type { Beat } from "@/content/story";
import { lengthOf, momentAt } from "@/lib/story";

const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

/** After a hidden tab or a slow frame, carry on from here instead of jumping ahead. */
const LONGEST_FRAME = 50;

function moveCargo(cargo: HTMLElement, part: number) {
  const way = ease(part);
  const { back, fade } = cargo.dataset;
  cargo.style.offsetDistance = `${(back === undefined ? way : 1 - way) * 100}%`;
  let shown = 1;
  if (fade === "in") shown = Math.min(1, part / 0.16);
  if (fade === "out") shown = Math.min(1, (1 - part) / 0.16);
  cargo.style.opacity = `${shown}`;
  cargo.style.transform = `scale(${0.6 + 0.4 * shown})`;
}

/**
 * Plays one beat and says which moment is on. The step bar and the cargo move
 * every frame, so they are written straight to the page and React only hears
 * about a new moment.
 */
export function useBeatClock({
  id,
  beat,
  running,
  still,
  onEnd,
  root,
}: {
  /** Changes when a beat starts over. */
  id: string;
  beat: Beat;
  running: boolean;
  /** With reduced motion a beat shows its last picture at once. */
  still: boolean;
  onEnd: () => void;
  root: RefObject<HTMLElement | null>;
}) {
  const played = useRef({ id, ms: 0 });
  const [now, setNow] = useState({ id, moment: 0 });
  const end = useEffectEvent(onEnd);

  useEffect(() => {
    if (played.current.id !== id) played.current = { id, ms: 0 };
    if (!running) return;
    const clock = played.current;
    const length = lengthOf(beat);
    let last = 0;
    let frame = 0;
    const tick = (time: number) => {
      clock.ms = Math.min(length, clock.ms + (last ? Math.min(LONGEST_FRAME, time - last) : 0));
      last = time;
      const { index, part } = momentAt(beat.moments, clock.ms);
      setNow((was) => (was.id === id && was.moment === index ? was : { id, moment: index }));

      const bar = root.current?.querySelector<HTMLElement>("[data-fill]");
      if (bar) bar.style.transform = `scaleX(${clock.ms / length})`;
      const cargo = root.current?.querySelector<HTMLElement>("[data-cargo]");
      // Until React has drawn the new moment, the cargo on the page belongs to the last one.
      if (cargo?.dataset.moment === `${id}-${index}`) moveCargo(cargo, part);

      if (clock.ms < length) frame = requestAnimationFrame(tick);
      else if (!beat.waits) end();
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [id, beat, running, root]);

  if (still) return beat.moments.length - 1;
  return now.id === id ? now.moment : 0;
}
