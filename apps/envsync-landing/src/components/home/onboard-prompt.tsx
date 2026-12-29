import { useEffect, useId, useRef, useState } from "react";

import { button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { AGENT_ONBOARD_PROMPT, copyAgentPrompt } from "@/content/agent-onboard-prompt";
import { AGENTS } from "@/content/agents";
import { announce } from "@/lib/announce";

const words = "[grid-area:1/1] [transition:opacity_0.18s,transform_0.3s_var(--ease-quint)]";

/** Copies the setup prompt. If the browser refuses, the prompt opens ready to copy by hand. */
export function OnboardPrompt() {
  const [outcome, setOutcome] = useState<"idle" | "copied" | "failed">("idle");
  const field = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hue = useId();

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (outcome === "failed") field.current?.select();
  }, [outcome]);

  const copy = async () => {
    clearTimeout(timer.current);
    if (await copyAgentPrompt()) {
      setOutcome("copied");
      announce("Prompt copied. Paste it into your agent.");
      timer.current = setTimeout(() => setOutcome("idle"), 3200);
    } else {
      setOutcome("failed");
      announce(
        "Your browser didn’t allow the copy. The prompt is selected, so you can copy it yourself.",
      );
    }
  };

  const fills: Record<string, string> = { "Claude Code": "#D97757", Codex: `url(#${hue})` };
  const copied = outcome === "copied";

  return (
    <div className="relative" data-outcome={outcome}>
      <button
        ref={trigger}
        type="button"
        data-testid="agent-onboard-copy"
        onClick={copy}
        aria-label="Onboard using your agent: copy the setup prompt"
        className={`group/onboard ${button("main", "lg")} gap-3 border border-line bg-frame! pr-5! pl-2! text-ink! hover:bg-surface! max-md:w-full max-xs:gap-2 max-xs:pr-3! max-xs:text-[16px] max-[346px]:gap-1.5 max-[346px]:pr-2! max-[346px]:text-[14px]`}
      >
        <span className="flex" aria-hidden="true">
          {AGENTS.map(({ name, path }) => (
            <i
              key={name}
              // At rest the discs overlap. Hovered, they fan out from the middle one and
              // turn darker than the button, which has just taken their own color.
              className="grid size-8 place-items-center rounded-full border border-draw bg-surface [transition:translate_0.35s_var(--ease-quint),background-color_0.15s] not-first:-ml-2 group-hover/onboard:bg-frame group-hover/onboard:first:-translate-x-1 group-hover/onboard:last:translate-x-1 group-focus-visible/onboard:first:-translate-x-1 group-focus-visible/onboard:last:translate-x-1"
            >
              <svg
                viewBox={name === "Codex" ? "2 2 20 20" : "0 0 24 24"}
                className="size-4.5 overflow-visible"
              >
                {name === "Codex" && (
                  <linearGradient
                    id={hue}
                    gradientUnits="userSpaceOnUse"
                    x1="12"
                    x2="12"
                    y1="3"
                    y2="21"
                  >
                    <stop stopColor="#B1A7FF" />
                    <stop offset=".5" stopColor="#7A9DFF" />
                    <stop offset="1" stopColor="#3941FF" />
                  </linearGradient>
                )}
                <path
                  d={path}
                  fill={fills[name] ?? "currentColor"}
                  fillRule={name === "Cursor" ? "evenodd" : undefined}
                />
              </svg>
            </i>
          ))}
        </span>
        <span className="grid text-left" aria-hidden="true">
          <span className={`${words} ${copied ? "transform-[translateY(-7px)] opacity-0" : ""}`}>
            Onboard using your agent
          </span>
          <span className={`${words} ${copied ? "" : "transform-[translateY(7px)] opacity-0"}`}>
            Copied. Paste it to start
          </span>
        </span>
        <Icon
          key={copied ? "done" : "copy"}
          name={copied ? "Approved" : "Copy"}
          className={`size-[19px] animate-[pop_0.22s_var(--ease-quint)] ${copied ? "text-accent-ink" : "text-muted"}`}
        />
      </button>
      {outcome === "failed" && (
        <div
          className="z-5 w-[min(520px,100vw_-_40px)] p-4 border border-line rounded-panel bg-frame text-left absolute top-[calc(100%_+_10px)] left-[50%] [translate:-50%] shadow-[0_24px_60px_#0000004d]"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setOutcome("idle");
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            setOutcome("idle");
            trigger.current?.focus();
          }}
        >
          <label htmlFor="onboard-prompt" className="mb-2 text-[15px] font-medium block">
            Copy this into your agent
          </label>
          <textarea
            id="onboard-prompt"
            ref={field}
            readOnly
            value={AGENT_ONBOARD_PROMPT}
            rows={9}
            className="w-full p-3 border border-line rounded-control bg-ground text-ink font-mono font-normal text-[13px]/[1.55] [resize:none] block"
          />
        </div>
      )}
    </div>
  );
}
