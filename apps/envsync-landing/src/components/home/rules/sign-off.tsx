import { useEffect, useRef, useState } from "react";

import { button } from "@/components/ui/button";
import { HoldButton } from "@/components/ui/hold-button";
import { Icon } from "@/components/ui/icon";
import { announce } from "@/lib/announce";
import { cx } from "@/lib/cx";

const ASKED = "STRIPE_KEY_OLD";

const KEYS = ["DATABASE_URL", "STRIPE_KEY", ASKED, "MAILER_TOKEN"];

const OUTCOMES = {
  waiting: "An agent asks to delete a secret",
  approved: "Approved by you. It’s gone.",
  rejected: "Rejected by you. It stays.",
};

const TICKS = ["See the change before it lands", "Approve or reject", "Your name stays on it"];

export function SignOff() {
  const [outcome, setOutcome] = useState<keyof typeof OUTCOMES>("waiting");
  const actions = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const decide = (next: keyof typeof OUTCOMES) => {
    touched.current = true;
    setOutcome(next);
    announce(OUTCOMES[next]);
  };
  // The pressed button leaves the page, so focus goes to the one that replaces it.
  useEffect(() => {
    if (touched.current) actions.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [outcome]);

  return (
    <>
      <ul className="z-1 gap-2 m-0 p-0 text-[15px] list-none grid absolute bottom-6 left-6 max-md:mx-5 max-md:mt-4 max-md:mb-0 max-md:static">
        {TICKS.map((tick) => (
          <li key={tick} className="items-center gap-2 flex">
            <Icon name="Check" strokeWidth={1.8} className="w-[17px] h-[17px] text-accent-ink" />
            {tick}
          </li>
        ))}
      </ul>
      <svg className="sign-arcs" viewBox="0 0 400 400" aria-hidden="true">
        {[70, 112, 154, 196].map((radius) => (
          <circle
            key={radius}
            cx="200"
            cy="200"
            r={radius}
            pathLength="360"
            strokeDasharray="318 42"
            transform="rotate(-25 200 200)"
            className="group-hover/card:rotate-40 group-hover/card:even:-rotate-30"
          />
        ))}
      </svg>
      <div className="w-65.5 px-4 pt-4 pb-5 rounded-[var(--radius-card)_var(--radius-card)_0_0] border border-draw bg-surface border-b-0 absolute bottom-0 right-6 max-md:w-auto max-md:left-5 max-md:right-5">
        <h4 className="min-h-[21px] m-0 text-[15px] font-medium leading-[1.4]">
          {OUTCOMES[outcome]}
        </h4>
        <ul
          aria-label="Secrets in production"
          className="min-h-[145px] mx-0 mt-2 mb-4 p-0 list-none"
        >
          {KEYS.map((key) => {
            const asked = key === ASKED;
            const gone = asked && outcome === "approved";
            const warn = asked && outcome === "waiting" ? "text-warn" : "";
            return (
              <li
                key={key}
                aria-hidden={gone}
                className={cx("transition-opacity duration-250 ease-[ease]", gone && "opacity-0")}
              >
                <span
                  className={cx(
                    "justify-between items-center gap-3 h-9 transition-[height] duration-400 ease-in-out text-[13px] flex overflow-hidden shadow-[inset_0_1px_#7f7f7f33]",
                    gone && "h-0!",
                  )}
                >
                  <code className={cx("text-[13px]", warn)}>{key}</code>
                  <span
                    className={cx("whitespace-nowrap", warn || "text-muted")}
                    aria-hidden="true"
                  >
                    {warn ? "to delete" : "••••••"}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
        <div className="flex gap-2" ref={actions}>
          {outcome === "waiting" ? (
            <>
              <HoldButton
                className={button("go", "md", "flex-[1_0_auto]")}
                label="Hold to approve"
                onConfirm={() => decide("approved")}
              >
                Hold to approve
              </HoldButton>
              <button
                type="button"
                className={button("key", "md", "flex-[1_0_auto]")}
                onClick={() => decide("rejected")}
              >
                Reject
              </button>
            </>
          ) : (
            <button
              type="button"
              className={button("key", "md", "flex-1")}
              onClick={() => decide("waiting")}
            >
              Ask again
            </button>
          )}
        </div>
      </div>
    </>
  );
}
