import { useState } from "react";

import { DashIcon } from "@/components/dashboard/icons";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Btn, IconBtn } from "@/components/dashboard/parts/buttons";
import { Pick } from "@/components/dashboard/parts/controls";
import { CARD, SMALL } from "@/components/dashboard/parts/styles";
import { cx } from "@/lib/cx";

const CHATS = [
  { title: "Why does checkout time out?", when: "Pinned, 41 min ago" },
  { title: "Which keys are unused?", when: "2 days ago" },
];

const MESSAGES: { mine?: boolean; did?: string; text: string; asks?: boolean }[] = [
  { mine: true, text: "Checkout times out on production but not on staging. What is different?" },
  {
    did: "Compared variables: Production and Staging, names and plain values only",
    text: "I compared the two environments. CHECKOUT_TIMEOUT_MS is 3000 on Production and 8000 on Staging. The other checkout settings match.",
  },
  { mine: true, text: "Can you raise it to 8000?" },
  {
    text: "Production is protected, so I can't change it myself. I can open a change request for an admin to approve.",
    asks: true,
  },
];

export function Assistant() {
  const { go, later } = useDashboard();
  const [asking, setAsking] = useState(true);
  const [draft, setDraft] = useState("");
  return (
    <div className="grid h-full min-h-0 flex-1 grid-cols-[264px_minmax(0,1fr)] phone:grid-cols-[minmax(0,1fr)]">
      <ul
        aria-label="Chats"
        className="grid content-start gap-0.5 overflow-y-auto border-r border-dash-line p-2 phone:border-r-0"
      >
        {CHATS.map(({ title, when }, index) => (
          <li
            key={title}
            className={cx(
              "flex items-center rounded-control pr-1",
              index === 0 ? "bg-dash-press" : "hover:bg-dash-hover",
            )}
          >
            <button
              type="button"
              aria-current={index === 0 ? "true" : undefined}
              onClick={index === 0 ? undefined : later}
              className="grid min-w-0 flex-1 cursor-pointer py-2 pr-1 pl-3 text-left"
            >
              <span className="truncate">{title}</span>
              <span className={`${SMALL} tabular-nums`}>{when}</span>
            </button>
            <IconBtn icon="more" label={`More for ${title}`} onClick={later} />
          </li>
        ))}
      </ul>
      <section aria-label={CHATS[0].title} className="flex min-h-0 min-w-0 flex-col">
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-8 *:mx-auto *:w-full *:max-w-170 phone:px-4 phone:py-5">
          {MESSAGES.map(({ mine, did, text, asks }) => (
            <div
              key={text}
              className={cx("grid gap-2", mine ? "justify-items-end" : "justify-items-start")}
            >
              <span className="sr-only">{mine ? "You" : "Assistant"}</span>
              {did && (
                <span className={`${SMALL} inline-flex max-w-full items-center gap-2`}>
                  <DashIcon name="approve" className="size-3.5" />
                  {did}
                </span>
              )}
              <p
                className={cx(
                  "text-[14px] leading-[1.55] wrap-anywhere",
                  mine && "max-w-[82%] rounded-card rounded-br-mark bg-dash-press px-3 py-2",
                )}
              >
                {text}
              </p>
              {asks && asking && (
                <div className="flex w-full flex-wrap items-center gap-4 rounded-card bg-dash-surface p-3 pl-4 inset-ring inset-ring-dash-line-strong">
                  <span className="grid min-w-0 flex-[1_1_220px]">
                    <b className="font-medium">Open a change request</b>
                    <span className={SMALL}>
                      CHECKOUT_TIMEOUT_MS from 3000 to 8000 on Production
                    </span>
                  </span>
                  <div className="flex gap-2">
                    <Btn onClick={() => setAsking(false)}>No</Btn>
                    <Btn look="main" onClick={() => go("storefront-approvals")}>
                      Allow once
                    </Btn>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            later();
          }}
          className={`${CARD} mx-auto mb-5 w-[calc(100%-48px)] max-w-176 flex-none p-1 inset-ring-dash-edge! focus-within:inset-ring-2 focus-within:inset-ring-focus! phone:mb-3 phone:w-[calc(100%-32px)]`}
        >
          <textarea
            rows={2}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            aria-label="Message"
            placeholder="Ask about your projects"
            className="block max-h-40 w-full resize-none bg-transparent px-3 py-2 text-[14px] outline-none phone:text-[16px] field-sizing-content placeholder:text-dash-soft"
          />
          <div className="flex items-center gap-1 p-0.5">
            <Pick label="Project it looks at, storefront" bare className="max-w-[44%]">
              <DashIcon name="project" className="size-4 text-dash-soft" />
              <span className="truncate">storefront</span>
            </Pick>
            <Pick label="Model, Large" bare className="max-w-[44%]">
              <span className="truncate">Large</span>
            </Pick>
            <Btn type="submit" disabled={!draft.trim()} className="ml-auto">
              Send
            </Btn>
          </div>
        </form>
      </section>
    </div>
  );
}
