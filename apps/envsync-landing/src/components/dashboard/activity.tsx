import { useState } from "react";

import type { DashIconName } from "@/components/dashboard/icon-paths";
import { DashIcon } from "@/components/dashboard/icons";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Btn } from "@/components/dashboard/parts/buttons";
import { Pick, Search } from "@/components/dashboard/parts/controls";
import { Tools } from "@/components/dashboard/parts/layout";
import { SMALL } from "@/components/dashboard/parts/styles";
import { ACTIVITY, type LogKind } from "@/content/dashboard";

const KINDS: Record<LogKind, { icon: DashIconName; color: string }> = {
  create: { icon: "add", color: "text-dash-good" },
  update: { icon: "edit", color: "text-dash-soft" },
  delete: { icon: "delete", color: "text-dash-bad" },
  view: { icon: "show", color: "text-dash-soft" },
  cli: { icon: "cli", color: "text-dash-soft" },
  auth: { icon: "device", color: "text-dash-soft" },
};

export function Activity() {
  const { later } = useDashboard();
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const days = ACTIVITY.map(({ day, lines }) => ({
    day,
    lines: lines.filter(([, , ...words]) => words.join(" ").toLowerCase().includes(wanted)),
  })).filter(({ lines }) => lines.length > 0);

  return (
    <>
      <Tools>
        <Search label="Search activity" value={query} onChange={setQuery} />
        {["All time", "Everything", "Anyone"].map((name) => (
          <Pick key={name} label={`Filter, ${name}`}>
            <span className="truncate">{name}</span>
          </Pick>
        ))}
      </Tools>
      <div className="grid justify-items-center gap-4 px-5 pb-10 phone:px-4">
        {days.length === 0 && (
          <p role="status" className="py-12 text-dash-soft">
            Nothing matches “{query}”.
          </p>
        )}
        {days.map(({ day, lines }) => (
          <section key={day} className="w-full">
            <h4
              className={`${SMALL} sticky top-0 z-2 border-b border-dash-line bg-dash py-2 font-normal!`}
            >
              {day}
            </h4>
            <ol>
              {lines.map(([at, kind, who, did, to], index) => (
                <li
                  key={`${at}${index}`}
                  className="grid min-h-[calc(var(--row)+1px)] grid-cols-[66px_18px_minmax(0,1fr)_14px] items-center gap-3 border-b border-dash-line py-1 phone:grid-cols-[18px_minmax(0,1fr)_auto] phone:py-2"
                >
                  <span className="text-dash-soft tabular-nums phone:order-3 phone:text-[12px]">
                    {at}
                  </span>
                  <DashIcon
                    name={KINDS[kind].icon}
                    className={`size-[15px] ${KINDS[kind].color}`}
                  />
                  <p className="truncate phone:whitespace-normal phone:wrap-anywhere">
                    <b className="font-medium">{who}</b> {did}{" "}
                    <span className="text-dash-soft">{to}</span>
                  </p>
                </li>
              ))}
            </ol>
          </section>
        ))}
        {!wanted && <Btn onClick={later}>Show 40 more</Btn>}
      </div>
    </>
  );
}
