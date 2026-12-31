import { type CSSProperties, useEffect, useRef, useState } from "react";

import { cx } from "@/lib/cx";

const HOLD = 900;

type HoldButtonProps = {
  label: string;
  onConfirm: () => void;
  busy?: string | false;
  look?: "main" | "line";
  disabled?: boolean;
  className?: string;
};

/** Asks for a held press, or two short ones for a keyboard or a switch. */
export function HoldButton({ label, onConfirm, busy, look = "line", disabled, className }: HoldButtonProps) {
  const [state, setState] = useState<"idle" | "holding" | "armed">("idle");
  const timer = useRef(0);
  const held = useRef(false);
  useEffect(() => () => clearTimeout(timer.current), []);
  const later = (run: () => void, wait: number) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(run, wait);
  };
  const confirm = () => {
    clearTimeout(timer.current);
    setState("idle");
    onConfirm();
  };
  const release = () => {
    if (state !== "holding") return;
    clearTimeout(timer.current);
    setState("idle");
  };
  const words = { idle: label, holding: "Keep holding", armed: "Press again to confirm" };
  return (
    <button
      type="button"
      className={cx("btn hold", className)}
      data-look={look}
      data-holding={state === "holding" ? "" : undefined}
      data-armed={state === "armed" ? "" : undefined}
      disabled={disabled || !!busy}
      style={{ "--hold-time": `${HOLD}ms` } as CSSProperties}
      onPointerDown={(event) => {
        held.current = false;
        if (event.button !== 0 || state === "armed") return;
        setState("holding");
        later(() => {
          held.current = true;
          confirm();
        }, HOLD);
      }}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
      onClick={() => {
        // The click that ends a full hold has nothing left to do.
        if (held.current) {
          held.current = false;
          return;
        }
        if (state === "armed") return confirm();
        setState("armed");
        later(() => setState("idle"), 4000);
      }}
    >
      <span className="hold-fill" aria-hidden="true" />
      <span className="hold-text" aria-live="polite">
        {busy || words[state]}
      </span>
    </button>
  );
}
