import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import { announce } from "@/lib/announce";
import { cx, flag } from "@/lib/cx";

const HOLD_MS = 900;
/** A press shorter than this reads as a click, so the button explains itself. */
const CLICK_MS = 300;

const isPress = (event: KeyboardEvent) => event.key === "Enter" || event.key === " ";

/** A button for things that should not happen by accident: it acts only when held. */
export function HoldButton({
  label,
  className,
  onConfirm,
  children,
}: {
  label: string;
  className?: string;
  onConfirm: () => void;
  children: ReactNode;
}) {
  const [holding, setHolding] = useState(false);
  const [hinted, setHinted] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const startedAt = useRef(0);

  const start = () => {
    if (timer.current) return;
    startedAt.current = performance.now();
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setHolding(false);
      onConfirm();
    }, HOLD_MS);
  };

  const stop = () => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    setHolding(false);
    if (performance.now() - startedAt.current < CLICK_MS) setHinted(true);
    else announce("Let go too soon. Nothing changed.");
  };

  const stopNow = useEffectEvent(stop);
  useEffect(() => {
    const cancel = () => stopNow();
    addEventListener("blur", cancel);
    addEventListener("scroll", cancel, { passive: true });
    return () => {
      clearTimeout(timer.current);
      removeEventListener("blur", cancel);
      removeEventListener("scroll", cancel);
    };
  }, []);

  return (
    <button
      type="button"
      className={cx("hold", className)}
      data-holding={flag(holding)}
      aria-label={label}
      aria-description="Hold for about a second. Letting go early stops it."
      onPointerDown={(event) => {
        if (event.button) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        start();
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onBlur={stop}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === "Escape") stop();
        if (!isPress(event)) return;
        event.preventDefault();
        if (!event.repeat) start();
      }}
      onKeyUp={(event) => {
        if (!isPress(event)) return;
        event.preventDefault();
        stop();
      }}
      onClick={(event) => {
        // Screen readers and voice control send a click with no press, so they confirm by asking twice.
        if (event.detail !== 0) return;
        if (hinted) onConfirm();
        else {
          setHinted(true);
          announce("Press again to approve.");
        }
      }}
    >
      <i data-hold-progress style={{ transitionDuration: holding ? `${HOLD_MS}ms` : undefined }} />
      <span>{hinted && !holding ? "Keep holding" : children}</span>
    </button>
  );
}
