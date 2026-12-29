import { Fragment, useEffect, useRef, useState } from "react";

import { Icon } from "@/components/ui/icon";
import { announce } from "@/lib/announce";
import { cx } from "@/lib/cx";

const WORDS = { idle: "Copy", copied: "Copied", failed: "Select it" };

export function CopyRow({
  text,
  panel,
  className,
}: {
  text: string;
  panel?: boolean;
  className?: string;
}) {
  const [outcome, setOutcome] = useState<keyof typeof WORDS>("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    let result: keyof typeof WORDS = "copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      result = "failed";
    }
    setOutcome(result);
    announce(result === "copied" ? "Copied" : "Couldn’t copy. Select the text instead.");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOutcome("idle"), 2000);
  };

  return (
    <div
      className={cx(
        "flex min-h-14 items-center gap-3",
        panel && "rounded-card bg-frame px-5 inset-ring inset-ring-line",
        className,
      )}
    >
      <code className="min-w-0 py-3 px-0 wrap-anywhere flex-1 text-[14px] leading-[1.5] max-md:text-[15px]">
        {/* Short words stay whole when the command wraps, so a flag is never split. */}
        {text.split(" ").map((word, at) => (
          <Fragment key={at}>
            {at > 0 && " "}
            {word.length < 20 ? <span className="whitespace-nowrap">{word}</span> : word}
          </Fragment>
        ))}
      </code>
      <button
        type="button"
        onClick={copy}
        aria-label={`Copy: ${text}`}
        data-outcome={outcome}
        className="justify-end items-center gap-2 min-w-24 min-h-11 text-muted cursor-pointer flex-none text-[15px] inline-flex data-[outcome=copied]:text-accent-ink hover:text-ink"
      >
        <Icon
          key={outcome}
          name={outcome === "copied" ? "Approved" : "Copy"}
          className="size-4.5 animate-[pop_0.22s_var(--ease-quint)]"
        />
        <span key={WORDS[outcome]} className="animate-[say_0.22s_var(--ease-quint)]">
          {WORDS[outcome]}
        </span>
      </button>
    </div>
  );
}
