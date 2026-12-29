import { useState } from "react";

import { EnvMark } from "@/components/dashboard/icons";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Pick, Segments } from "@/components/dashboard/parts/controls";
import { PageNote, Tools } from "@/components/dashboard/parts/layout";
import { Avatar } from "@/components/dashboard/parts/people";
import { CODE, INPUT, SMALL } from "@/components/dashboard/parts/styles";
import { Diff } from "@/components/dashboard/diff";
import { HoldButton } from "@/components/ui/hold-button";
import { SNAPSHOTS } from "@/content/dashboard";
import { cx } from "@/lib/cx";

const LAST = SNAPSHOTS.length - 1;

export function Recovery() {
  const { later, toast } = useDashboard();
  const [open, setOpen] = useState(1);
  const [message, setMessage] = useState("");
  const snapshot = SNAPSHOTS[open];
  const undone = SNAPSHOTS.slice(0, open).flatMap(({ adds }) => adds);
  const at = (LAST - open) / LAST;

  return (
    <>
      <Tools>
        <PageNote>
          Every change saves a snapshot of the whole environment. Going back adds a new one, so
          nothing is ever lost.
        </PageNote>
        <Segments
          label="Kind"
          value="secrets"
          onChange={later}
          items={[
            { id: "secrets", name: "Secrets" },
            { id: "variables", name: "Variables" },
          ]}
        />
        <Pick label="Environment, Development">
          <EnvMark env="Development" />
          <span className="truncate">Development</span>
        </Pick>
        <Segments
          label="Time range"
          value="all"
          onChange={later}
          items={[
            { id: "24h", name: "24h" },
            { id: "7d", name: "7d" },
            { id: "30d", name: "30d" },
            { id: "all", name: "All" },
            { id: "custom", name: "Custom" },
          ]}
        />
      </Tools>

      <div className="grid flex-1 grid-cols-[minmax(280px,380px)_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] border-t border-dash-line slim:block">
        <div className="col-span-full border-b border-dash-line px-5 py-3">
          <div className="grid gap-1 px-[9px]">
            <div className="relative h-8 has-focus-visible:[&>b]:outline-2 has-focus-visible:[&>b]:outline-focus">
              <span
                className="absolute inset-x-0 top-[15px] h-0.5 rounded-full"
                style={{
                  background: `linear-gradient(to right, var(--color-dash-text) ${at * 100}%, var(--color-dash-line) 0)`,
                }}
              />
              {SNAPSHOTS.map(({ title }, index) => (
                <i
                  key={title}
                  className={cx(
                    "absolute top-3 -ml-1 size-2 rounded-full bg-dash-line-strong shadow-[0_0_0_2px_var(--color-dash)]",
                    index === open && "opacity-0",
                  )}
                  style={{ left: `${((LAST - index) / LAST) * 100}%` }}
                />
              ))}
              <b
                className="absolute top-[7px] -ml-[9px] size-4.5 rounded-full border-2 border-dash-good bg-dash outline-offset-2 before:absolute before:inset-[3px] before:rounded-full before:bg-dash-good"
                style={{ left: `${at * 100}%` }}
              />
              <input
                type="range"
                min={0}
                max={LAST}
                value={LAST - open}
                onChange={(event) => setOpen(LAST - Number(event.target.value))}
                aria-label="Snapshot"
                aria-valuetext={`${snapshot.title}, ${snapshot.date}`}
                className="absolute inset-y-0 -left-[9px] h-full w-[calc(100%+18px)] cursor-pointer opacity-0"
              />
            </div>
            <div
              aria-hidden="true"
              className="grid grid-cols-[1fr_auto_1fr] gap-3 text-[12px] text-dash-soft"
            >
              <span>{SNAPSHOTS[LAST].date}</span>
              <span className="text-dash-text">{snapshot.date}</span>
              <span className="text-right">Now</span>
            </div>
          </div>
        </div>

        <ol
          aria-label="Snapshots"
          className="border-r border-dash-line slim:max-h-68 slim:overflow-y-auto slim:border-r-0 slim:border-b"
        >
          {SNAPSHOTS.map(({ title, who, when, adds }, index) => (
            <li key={title}>
              <button
                type="button"
                aria-pressed={index === open}
                onClick={() => setOpen(index)}
                className="grid min-h-14 w-full cursor-pointer grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-3 border-b border-dash-line px-5 py-2 text-left hover:bg-dash-hover focus-visible:-outline-offset-2 aria-pressed:bg-dash-press"
              >
                <Avatar name={who} />
                <span className="grid min-w-0">
                  <span className="truncate">{title}</span>
                  <span className={`${SMALL} truncate`}>
                    {who}, {adds.length} {adds.length === 1 ? "change" : "changes"}
                  </span>
                </span>
                <span className={`${SMALL} tabular-nums`}>{when}</span>
              </button>
            </li>
          ))}
        </ol>

        <section
          aria-live="polite"
          className="grid max-w-190 min-w-0 content-start gap-4 px-6 pt-6 slim:px-4 slim:pt-4 slim:pb-8"
        >
          <header>
            <h4 className="font-medium mb-1 text-[18px] leading-[1.3] tracking-[-0.01em] wrap-anywhere">
              {snapshot.title}
            </h4>
            <p className="text-dash-soft">
              {snapshot.at ?? "Today at 11:51 AM"} by {snapshot.who}{" "}
              {snapshot.id && (
                <span className="ml-0.5 inline-block px-1 py-0.5">
                  <code
                    className={`${CODE} underline decoration-dash-line-strong underline-offset-3`}
                  >
                    {snapshot.id}
                  </code>
                </span>
              )}
            </p>
          </header>
          {undone.length === 0 ? (
            <p>This is what Development holds now, so there is nothing to go back to.</p>
          ) : (
            <>
              <div className="grid min-w-0 gap-1">
                <p className="font-medium">Compare with</p>
                <Pick label="Compare with, Development now" className="w-full">
                  <span className="truncate">Development now</span>
                </Pick>
              </div>
              <h5 className="-mb-2 font-medium">
                Going back changes {undone.length} {undone.length === 1 ? "key" : "keys"} in
                Development
              </h5>
              <Diff
                kinds={false}
                changes={undone.map((key) => ({ key, kind: "Secret", what: "Deleted" }))}
              />
              <div className="sticky bottom-0 grid justify-items-start gap-3 border-t border-dash-line bg-dash py-4 slim:static">
                <label className="grid w-full gap-1">
                  <span className="font-medium">Message</span>
                  <input
                    type="text"
                    value={message}
                    onChange={(event) => setMessage(event.target.value)}
                    placeholder={`Back to “${snapshot.title}”`}
                    spellCheck={false}
                    autoComplete="off"
                    className={INPUT}
                  />
                </label>
                <HoldButton
                  label={`Hold to roll back Development to ${snapshot.title}`}
                  className="inline-flex h-10 min-w-52.5 cursor-pointer items-center justify-center rounded-control bg-accent px-3 font-medium whitespace-nowrap text-on-accent select-none slim:h-12 slim:w-full"
                  onConfirm={() => {
                    setMessage("");
                    toast({
                      title: "Development rolled back",
                      text: `It holds “${snapshot.title}” again.`,
                      done: true,
                    });
                  }}
                >
                  Hold to roll back Development
                </HoldButton>
              </div>
            </>
          )}
        </section>
      </div>
    </>
  );
}
