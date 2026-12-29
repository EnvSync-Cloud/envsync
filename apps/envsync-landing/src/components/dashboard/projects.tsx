import { useState } from "react";

import type { DashIconName } from "@/components/dashboard/icon-paths";
import { DashIcon, EnvMark, Status } from "@/components/dashboard/icons";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Letter } from "@/components/dashboard/parts/badges";
import { Btn, IconBtn } from "@/components/dashboard/parts/buttons";
import { Search, Segments } from "@/components/dashboard/parts/controls";
import { Line, Lines, Next, Section } from "@/components/dashboard/parts/layout";
import { Avatar, People } from "@/components/dashboard/parts/people";
import { CARD, SMALL } from "@/components/dashboard/parts/styles";
import { type DashboardView, requestsOf } from "@/components/dashboard/views";
import { PEOPLE, PROJECTS } from "@/content/dashboard";

const NOTICES: { icon: DashIconName; title: string; small: string; to?: DashboardView }[] = [
  {
    icon: "token",
    title: "The token Preview deploys expires in 9 days",
    small: "storefront",
    to: "storefront-settings",
  },
  {
    icon: "certificate",
    title: "The certificate for api.kettle.internal expires in 11 days",
    small: "Certificates",
  },
  {
    icon: "missing",
    title: "1 secret isn't in Production yet",
    small: "storefront",
    to: "storefront-secrets",
  },
];

export function Projects() {
  const { go, later, statuses } = useDashboard();
  const [query, setQuery] = useState("");
  const pending = (project?: string) =>
    requestsOf(project).filter(({ id }) => statuses[id] === "pending");
  const shown = PROJECTS.filter(({ name, text }) =>
    `${name} ${text}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const open = requestsOf().filter(({ id }) => ["pending", "failed"].includes(statuses[id]));

  return (
    <div className="mx-auto grid w-full max-w-370 grid-cols-[minmax(0,1fr)_340px] items-start gap-8 px-5 pt-5 pb-16 @max-[1181px]/dash:grid-cols-[minmax(0,1fr)_290px] @max-[1181px]/dash:gap-6 slim:grid-cols-[minmax(0,1fr)] phone:px-4 phone:pt-4">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">
        <div className="flex gap-2">
          <Search
            label="Search projects"
            value={query}
            onChange={setQuery}
            className="min-w-0! flex-1"
          />
          <Segments
            label="Layout"
            value="cards"
            onChange={later}
            items={[
              { id: "cards", name: "Cards", icon: "overview" },
              { id: "list", name: "List", icon: "list" },
            ]}
          />
        </div>
        {shown.length === 0 && (
          <p role="status" className="py-12 text-center text-dash-soft">
            Nothing matches “{query}”.
          </p>
        )}
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] gap-4">
          {shown.map(({ name, text, last, who, where, envs, keys }) => {
            const waiting = pending(name).length;
            return (
              <li
                key={name}
                className={`${CARD} relative flex min-w-0 flex-col gap-4 p-4 transition-shadow duration-120 hover:inset-ring-dash-line-strong`}
              >
                <header className="flex min-w-0 items-center gap-3">
                  <Letter className="size-9 rounded-control text-[15px] font-medium">{name}</Letter>
                  <div className="grid min-w-0 flex-1">
                    <h4 className="font-medium truncate text-[14px]">
                      <button
                        type="button"
                        onClick={() =>
                          name === "storefront" ? go("storefront-overview") : later()
                        }
                        className="cursor-pointer outline-none after:absolute after:inset-0 after:rounded-card focus-visible:after:outline-2 focus-visible:after:outline-focus"
                      >
                        {name}
                      </button>
                    </h4>
                    <p className="truncate text-dash-soft">{text}</p>
                  </div>
                  <IconBtn icon="more" label={`More for ${name}`} onClick={later} className="z-1" />
                </header>
                <div className="grid min-h-11.25 content-start gap-1">
                  <p className="truncate">{last}</p>
                  <p className={`${SMALL} flex min-w-0 items-center gap-2`}>
                    <Avatar name={who} />
                    <span className="truncate">
                      {who} in {where}
                    </span>
                  </p>
                </div>
                <footer className="mt-auto flex min-h-6 items-center justify-between gap-3 border-t border-dash-line pt-3">
                  <span className="inline-flex flex-none items-center gap-1">
                    {envs.map((env) => (
                      <EnvMark key={env} env={env} />
                    ))}
                    <span className={`${SMALL} ml-1 tabular-nums`}>
                      {envs.length} {envs.length === 1 ? "environment" : "environments"}
                    </span>
                  </span>
                  {waiting > 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        go(name === "storefront" ? "storefront-approvals" : "requests")
                      }
                      className="relative z-1 -mr-2 inline-flex cursor-pointer items-center gap-1 rounded-mark px-2 py-0.5 text-[12px] whitespace-nowrap hover:bg-dash-hover phone:min-h-10"
                    >
                      <Status status="pending" />
                      {waiting} waiting
                    </button>
                  ) : (
                    keys && <span className={`${SMALL} tabular-nums`}>{keys} keys</span>
                  )}
                </footer>
              </li>
            );
          })}
        </ul>
      </div>

      <aside
        aria-label="What needs you"
        className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-6"
      >
        <Section
          title="Waiting for a decision"
          action={
            <Btn look="ghost" onClick={() => go("requests")}>
              See all
            </Btn>
          }
        >
          <Lines>
            {open.length === 0 && <Line title="Nothing is waiting." />}
            {open.map(({ id, title, by, through, project, asked }) => (
              <Line
                key={id}
                start={<Status status={statuses[id]} />}
                title={title}
                small={`${through ? `${by} through ${through}` : by}, ${project}`}
                end={<span className={`${SMALL} tabular-nums`}>{asked}</span>}
                onClick={() => go("requests")}
              />
            ))}
          </Lines>
        </Section>
        <Section title="Worth a look">
          <Lines>
            {NOTICES.map(({ icon, title, small, to }) => (
              <Line
                key={title}
                start={<DashIcon name={icon} className="size-4 text-dash-soft" />}
                title={title}
                small={small}
                end={<Next />}
                wraps
                onClick={() => (to ? go(to) : later())}
              />
            ))}
          </Lines>
        </Section>
        <Section
          title="People"
          action={
            <Btn look="ghost" onClick={later}>
              See all
            </Btn>
          }
        >
          <Lines>
            <Line
              start={<People names={Object.values(PEOPLE)} />}
              title="6 people"
              end={<Next />}
              onClick={later}
            />
          </Lines>
        </Section>
      </aside>
    </div>
  );
}
