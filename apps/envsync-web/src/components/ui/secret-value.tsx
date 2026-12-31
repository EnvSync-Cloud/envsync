import { type CSSProperties, useEffect, useRef, useState } from "react";

import { AppError } from "@/lib/app-error";
import { useBusy } from "@/lib/use-busy";

import { Icon } from "./icon";
import { toast } from "./toast";

const SECONDS = 15;

type SecretValueProps = {
  name: string;
  /** Asks the server for the value. It is kept only while it is on screen. */
  load: () => Promise<string>;
  wrap?: boolean;
  className?: string;
};

export function SecretValue({ name, load, wrap, className }: SecretValueProps) {
  const [value, setValue] = useState<string | null>(null);
  const [busy, run] = useBusy();
  const timer = useRef(0);
  const shown = value !== null;
  useEffect(() => () => clearTimeout(timer.current), []);
  const toggle = () => {
    clearTimeout(timer.current);
    if (shown) return setValue(null);
    void run(async () => {
      try {
        setValue(await load());
        timer.current = window.setTimeout(() => setValue(null), SECONDS * 1000);
      } catch (error) {
        toast.error(`${name} couldn't be shown`, {
          description: error instanceof AppError ? error.message : "Try again.",
        });
      }
    });
  };
  return (
    <span className={`peek ${className ?? ""}`} data-wrap={wrap || undefined} data-shown={shown ? "" : undefined}>
      <code className="peek-value hdx-mask">{shown ? value : <span aria-label="Hidden value">••••••••••••</span>}</code>
      <button
        type="button"
        className="icon-btn"
        aria-label={`${shown ? "Hide" : "Show"} the value of ${name}`}
        aria-pressed={shown}
        aria-busy={busy || undefined}
        data-shown={shown ? "" : undefined}
        style={{ "--peek-time": `${SECONDS}s` } as CSSProperties}
        onClick={toggle}
      >
        <Icon name={shown ? "Hide" : "Show"} />
        <svg className="peek-ring" viewBox="0 0 28 28" aria-hidden="true">
          <circle cx="14" cy="14" r="12" pathLength={1} />
        </svg>
      </button>
    </span>
  );
}
