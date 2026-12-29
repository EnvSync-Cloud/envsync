import { useState } from "react";

import { Agent, Bubble } from "@/components/drawings/agent";
import { button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pills } from "@/components/ui/tabs";
import { type HandoverId, HANDOVERS } from "@/content/handover";
import { cx } from "@/lib/cx";

const WAYS = Object.entries(HANDOVERS).map(([id, { label }]) => [id as HandoverId, label] as const);

export function HandoverDemo() {
  const [way, setWay] = useState<HandoverId>("call");
  const [at, setAt] = useState(2);
  const { says, steps } = HANDOVERS[way];
  const last = at === steps.length - 1;
  const step = steps[at];

  return (
    <div>
      <div className="justify-between items-center gap-y-3 gap-x-6 flex-wrap flex">
        <Pills
          label="Ways to hand over a secret"
          value={way}
          onChange={(next) => {
            setWay(next);
            setAt(0);
          }}
          options={WAYS}
        />
        <button
          type="button"
          className={button("main", "md", "min-w-31 max-md:w-full")}
          onClick={() => setAt(last ? 0 : at + 1)}
        >
          {last ? "Start again" : "Next step"}
        </button>
      </div>
      <div className="gap-6 mt-6 grid-cols-[230px_minmax(0,1fr)] items-end grid max-[861px]:grid-cols-1">
        <div className="justify-items-center grid">
          <Bubble says={says} className="mb-4 text-[16px]" />
          <Agent
            mood={last ? "glad" : at === 0 ? "type" : "wait"}
            watches="broker"
            className="w-55 max-md:w-45"
          />
        </div>
        <div className="border border-draw rounded-card bg-surface relative overflow-hidden">
          <header
            aria-hidden="true"
            className="grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)] grid border-b border-b-draw max-md:grid-cols-1 max-md:hidden"
          >
            <b className="py-3 px-5 text-[15px] font-medium">Your agent sees</b>
            <b className="py-3 px-5 text-[15px] font-medium border-l-2 border-l-accent">
              EnvSync does
            </b>
          </header>
          <ol aria-label="Step by step" className="m-0 p-0 list-none relative max-md:min-h-0">
            {steps.map(({ agent, note, ours, secret, you }, index) => {
              const shade = index > at ? "opacity-0" : index < at ? "opacity-80" : "";
              const fade = cx("transition-opacity duration-300", shade);
              return (
                <li
                  key={`${way}${index}`}
                  aria-current={index === at ? "step" : undefined}
                  aria-hidden={index > at}
                  className={cx(
                    "grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)] grid min-h-23 transition-opacity duration-300 ease-[ease] relative max-md:grid-cols-1 max-md:data-[state=next]:hidden not-first:border-t not-first:border-t-draw",
                    index > at && "max-md:hidden",
                  )}
                >
                  {/* The row itself can be pressed. A keyboard has the button above. */}
                  <button
                    type="button"
                    onClick={() => setAt(index)}
                    aria-label={`Step ${index + 1}`}
                    tabIndex={-1}
                    className="z-1 cursor-pointer absolute inset-0"
                  />
                  <p className="content-center gap-1 py-3 px-5 text-[16px] leading-[1.4] grid max-md:py-3 max-md:px-4 max-md:content-start">
                    <code className={cx("text-[14px] wrap-anywhere", fade)}>{agent}</code>
                    <span className={cx("text-[15px] text-muted", fade)}>{note}</span>
                  </p>
                  <p className="content-center gap-1 py-3 px-5 text-[16px] leading-[1.4] grid max-md:py-3 max-md:px-4 max-md:content-start border-l-2 border-l-accent bg-accent/5">
                    <span className={cx("flex gap-2", fade)}>
                      {you && (
                        <Icon
                          name="Human sponsor"
                          strokeWidth={1.8}
                          className="mt-0.5 size-[19px] text-accent-ink"
                        />
                      )}
                      {ours}
                    </span>
                    {secret && (
                      <mark
                        className={cx(
                          "max-w-full py-0.5 px-2 rounded-mark bg-accent text-on-accent font-mono font-normal text-[13px]/[1.45] wrap-anywhere animate-[rise-small_0.35s_var(--ease-quint)] justify-self-start",
                          fade,
                        )}
                      >
                        {secret}
                      </mark>
                    )}
                  </p>
                </li>
              );
            })}
          </ol>
          <p className="sr-only" role="status">
            Step {at + 1}. Your agent: {step.agent} {step.note} EnvSync: {step.ours}
          </p>
        </div>
      </div>
    </div>
  );
}
