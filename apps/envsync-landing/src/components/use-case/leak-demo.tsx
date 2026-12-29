import { useState } from "react";

import { button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { announce } from "@/lib/announce";
import { cx, flag } from "@/lib/cx";

interface Use {
  at: string;
  who: string;
  what: string;
  ours?: boolean;
  bad?: boolean;
}

const KEY = "DATABASE_URL";
const LOG: Use[] = [
  { at: "09:02", who: "Priya", what: "Read MAILER_TOKEN" },
  { at: "09:14", who: "storefront-api", what: `Used ${KEY}`, ours: true },
  { at: "09:31", who: "report-writer", what: `Used ${KEY}`, ours: true, bad: true },
  { at: "09:33", who: "Ravi", what: "Changed SEARCH_KEY" },
  { at: "09:40", who: "report-writer", what: `Used ${KEY}`, ours: true, bad: true },
];

const STEPS: { ask: string; done: string; says: string; adds?: Use }[] = [
  {
    ask: "See who used it",
    done: "3 uses, by 2 callers",
    says: "Three uses found, by two callers.",
  },
  {
    ask: "Shut the agent out",
    done: "report-writer is out",
    says: "report-writer is shut out. Its next request was refused.",
    adds: {
      at: "09:46",
      who: "report-writer",
      what: "Refused. It’s been shut out",
      ours: true,
      bad: true,
    },
  },
  {
    ask: "Replace the key",
    done: "New key in use",
    says: "The new key is in use. The old one works for one more hour.",
    adds: { at: "09:47", who: "storefront-api", what: `Used the new ${KEY}`, ours: true },
  },
];

export function LeakDemo() {
  const [done, setDone] = useState(0);
  const replaced = done === STEPS.length;
  const log = [...LOG, ...STEPS.slice(0, done).flatMap(({ adds }) => adds ?? [])];

  return (
    <div className="gap-5 grid-cols-[340px_minmax(0,1fr)] grid max-lg:grid-cols-[280px_minmax(0,1fr)] max-md:grid-cols-1">
      <div className="border border-draw rounded-card bg-surface [--slider-ground:var(--color-surface)] p-6 max-md:p-4">
        <p>
          <b className="font-display font-medium text-[20px]/[1.3] tracking-[-0.018em] block">
            {KEY} turned up in a public repo
          </b>
          <span className="mt-1 text-muted text-[16px] block">It’s 09:45. Three things to do.</span>
        </p>
        <ol className="gap-2 mx-0 mt-5 mb-0 p-0 list-none grid">
          {STEPS.map((step, at) => (
            <li key={step.ask} className="min-h-12">
              {at < done ? (
                <p className="items-center gap-3 min-h-12 animate-[say_0.25s_var(--ease-quint)] font-medium flex">
                  <Icon name="Check" className="size-5 text-accent-ink" /> {step.done}
                </p>
              ) : (
                <button
                  type="button"
                  className={button(at === done ? "main" : "key", "md", "min-h-12! w-full")}
                  onClick={() => {
                    announce(step.says);
                    setDone(at + 1);
                  }}
                  disabled={at !== done}
                >
                  {step.ask}
                </button>
              )}
            </li>
          ))}
        </ol>
        {replaced && (
          <button
            type="button"
            className="min-h-11 py-0 px-1 text-ink underline decoration-line-strong underline-offset-4 cursor-pointer text-[15px] font-medium mt-2"
            onClick={() => setDone(0)}
          >
            Start over
          </button>
        )}
      </div>
      <div className="border border-draw rounded-card bg-surface [--slider-ground:var(--color-surface)] px-6 pt-2 pb-5 flex-col justify-between flex max-md:px-4 max-md:pt-1 max-md:pb-4">
        <ol className="min-h-84 m-0 p-0 list-none max-md:min-h-0" aria-label="Activity log">
          {log.map(({ at, who, what, ours, bad }, index) => {
            const found = done > 0 && bad;
            return (
              <li
                key={at}
                data-new={flag(index >= LOG.length)}
                className={cx(
                  "gap-y-0 gap-x-3 border-b border-b-draw grid-cols-[52px_150px_minmax(0,1fr)] items-center min-h-12 text-[16px] transition-opacity duration-300 ease-[ease] grid max-lg:py-2 max-lg:px-0 max-lg:grid-cols-[50px_minmax(0,1fr)] data-new:animate-[rise-small_0.35s_var(--ease-quint)]",
                  done > 0 && !ours && "opacity-50",
                )}
              >
                <time className="font-mono font-normal text-[14px]/[1] text-muted max-lg:row-[1/3]">
                  {at}
                </time>
                <b className={cx("font-medium", found && "text-danger")}>{who}</b>
                <span className={cx("max-lg:col-start-2", found ? "text-danger" : "text-muted")}>
                  {what}
                </span>
              </li>
            );
          })}
        </ol>
        <div
          className="mt-4 text-[15px]"
          role="img"
          aria-label={
            replaced
              ? "The old key works until 10:47. The new key works from 09:47."
              : "The old key is the only one, with no end date."
          }
        >
          <p className="grid-cols-[70px_minmax(0,1fr)] items-center h-7 grid">
            <span>Old key</span>
            <i
              className={cx(
                "rounded-full bg-wire-lit origin-[0] h-2 transition-[scale] duration-800 ease-in-out",
                replaced && "[scale:0.595_1]",
              )}
            />
          </p>
          <p className="grid-cols-[70px_minmax(0,1fr)] items-center h-7 grid">
            <span>New key</span>
            <i
              className={cx(
                "ml-[26%] h-2 origin-[0] rounded-full bg-accent transition-[scale] duration-800 ease-in-out",
                !replaced && "[scale:0_1]",
              )}
            />
          </p>
          <div className="mt-1 mb-0 mr-0 ml-17.5 text-muted justify-between text-[14px] flex">
            <span>09:00</span>
            <span>{replaced ? "Both work until 10:47" : "No end date"}</span>
            <span>12:00</span>
          </div>
        </div>
      </div>
    </div>
  );
}
