import { useEffect, useRef, useState } from "react";

import { button } from "@/components/ui/button";
import { HoldButton } from "@/components/ui/hold-button";
import { announce } from "@/lib/announce";
import { flag } from "@/lib/cx";

interface Version {
  number: number;
  text: string;
  by: string;
  keys: string[];
}

const ASKED = "SEARCH_KEY";
const KEYS = ["DATABASE_URL", "STRIPE_KEY", "MAILER_TOKEN", ASKED];
const withoutAsked = KEYS.filter((key) => key !== ASKED);
const PAST: Version[] = [
  { number: 41, text: "Changed STRIPE_KEY", by: "Priya", keys: KEYS },
  { number: 40, text: "Added SEARCH_KEY", by: "Ravi", keys: KEYS },
  { number: 39, text: "Changed DATABASE_URL", by: "Priya", keys: withoutAsked },
];
const TITLES = {
  waiting: "An agent asks to change Production",
  approved: "You approved this",
  rejected: "You rejected this",
};

export function ProductionDemo() {
  const [outcome, setOutcome] = useState<keyof typeof TITLES>("waiting");
  const [versions, setVersions] = useState(PAST);
  const actions = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const [now] = versions;
  const waiting = outcome === "waiting";

  // The pressed button leaves the page, so focus goes to the one that replaces it.
  useEffect(() => {
    if (touched.current) actions.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [outcome]);

  const add = (text: string, by: string, keys: string[]) => {
    const number = now.number + 1;
    setVersions([{ number, text, by, keys }, ...versions]);
    announce(`Version ${number}: ${text}.`);
  };
  const move = (next: keyof typeof TITLES) => {
    touched.current = true;
    setOutcome(next);
  };

  return (
    <div className="gap-5 grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] grid max-md:grid-cols-1">
      <section
        className="border border-draw rounded-card bg-surface [--slider-ground:var(--color-surface)] p-6 max-md:p-4"
        aria-label="Request"
      >
        <p>
          <b className="font-display font-medium text-[20px]/[1.3] tracking-[-0.018em] block">
            {TITLES[outcome]}
          </b>
          <span className="mt-1 text-muted text-[16px] block">
            “Search moved to the new service, so this key isn’t used any more.”
          </span>
        </p>
        <ul aria-label="Keys in Production" className="my-4">
          {KEYS.map((key) => {
            const there = now.keys.includes(key);
            const asked = key === ASKED && waiting;
            return (
              <li
                key={key}
                className="border-t border-t-draw justify-between items-center min-h-12 text-[15px] transition-opacity duration-300 ease-[ease] flex last:border-b last:border-b-draw"
              >
                <code
                  className={`text-[14px] ${asked ? "text-warn" : there ? "" : "text-muted line-through"}`}
                >
                  {key}
                </code>
                <span className={asked ? "text-warn" : "text-muted"}>
                  {asked ? "Will be removed" : there ? "Stays" : "Removed"}
                </span>
              </li>
            );
          })}
        </ul>
        <div ref={actions} className="flex gap-2">
          {waiting ? (
            <>
              <HoldButton
                className={button("go")}
                label="Hold to approve"
                onConfirm={() => {
                  move("approved");
                  add(`Removed ${ASKED}`, "Asked by an agent, approved by you", withoutAsked);
                }}
              >
                Hold to approve
              </HoldButton>
              <button
                type="button"
                className={button("key")}
                onClick={() => {
                  move("rejected");
                  announce("Rejected. Production stays as it was.");
                }}
              >
                Reject
              </button>
            </>
          ) : (
            <button
              type="button"
              className={button("key")}
              onClick={() => {
                move("waiting");
                setVersions(PAST);
              }}
            >
              Start over
            </button>
          )}
        </div>
      </section>
      <section
        className="border border-draw rounded-card bg-surface [--slider-ground:var(--color-surface)] p-6 max-md:p-4"
        aria-label="History of Production"
      >
        <h3 className="font-sans font-normal text-[15px]/[1.4] text-muted">
          Production, version by version
        </h3>
        <ol className="relative mt-4">
          {versions.slice(0, 5).map(({ number, text, by, keys }, at) => (
            <li
              key={number}
              data-now={flag(at === 0)}
              className="justify-between items-center gap-4 min-h-18 pl-[calc(20px_+_16px)] flex relative before:content-[''] before:border-2 before:border-off before:bg-surface before:z-1 before:rounded-full before:w-4.5 before:h-4.5 before:absolute before:top-[calc(50%_-_9px)] before:left-[3px] after:content-[''] after:bg-off after:w-0.5 after:h-full after:absolute after:top-[50%] after:left-[11px] data-now:animate-[rise-small_0.35s_var(--ease-quint)] data-now:before:border-accent"
            >
              <p>
                <b className="text-[17px] font-medium">{text}</b>
                <span className="text-muted text-[15px] block">
                  Version {number}. {by}
                </span>
              </p>
              {at === 0 ? (
                <em className="whitespace-nowrap text-accent-ink text-[15px] not-italic">In use</em>
              ) : (
                <button
                  type="button"
                  onClick={() => add(`Went back to version ${number}`, "You, as an admin", keys)}
                  // One way back is enough to show it, and the list keeps its height.
                  disabled={versions.length > 4 || waiting}
                  aria-label={`Go back to version ${number}`}
                  className="min-h-11 py-0 px-1 text-ink underline decoration-line-strong underline-offset-4 cursor-pointer text-[15px] font-medium flex-none disabled:invisible"
                >
                  Go back
                </button>
              )}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
