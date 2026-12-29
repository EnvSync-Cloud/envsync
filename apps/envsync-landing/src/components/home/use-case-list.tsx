import { useState } from "react";

import { Haze } from "@/components/drawings/haze";
import { Arrow } from "@/components/ui/icon";
import { SiteLink } from "@/components/ui/site-link";
import { USE_CASE_IDS, USE_CASES, type UseCaseId } from "@/content/use-cases";

export function UseCaseList() {
  const [near, setNear] = useState<UseCaseId>(USE_CASE_IDS[0]);
  const { figure, text, source } = USE_CASES[near].proof;
  return (
    <div
      data-reveal-each
      className="gap-8 grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] grid max-md:grid-cols-1"
    >
      <ul className="m-0 p-0 list-none max-md:px-2">
        {USE_CASE_IDS.map((id) => (
          <li key={id}>
            <SiteLink
              href={`/use-cases/${id}`}
              onPointerEnter={(event) => event.pointerType === "mouse" && setNear(id)}
              onFocus={() => setNear(id)}
              className="items-center gap-y-0 gap-x-4 py-4 pr-4 pl-0 border-t border-t-line transition-[padding] duration-300 ease-quint grid-cols-[minmax(0,1fr)_auto] grid relative no-underline! hover:pl-2 group/job [li:last-child>&]:border-b [li:last-child>&]:border-b-line"
            >
              <b className="font-display font-medium text-[23px]/[1.25] tracking-[-0.022em] max-md:text-[21px]">
                {USE_CASES[id].name}
              </b>
              <span className="text-muted row-start-2">{USE_CASES[id].short}</span>
              <span className="col-start-2 row-span-2 row-start-1 text-mark group-hover/job:text-ink">
                <Arrow />
              </span>
            </SiteLink>
          </li>
        ))}
      </ul>
      {/* The same words are on each use case's own page. */}
      <div
        className="min-h-full p-6 rounded-panel bg-haze-ground items-end flex relative overflow-hidden max-md:hidden"
        aria-hidden="true"
      >
        <Haze look="stage" />
        <p key={near} className="animate-[say_0.28s_var(--ease-quint)] grid relative">
          <b className="font-display font-medium text-[clamp(48px,5.4vw,76px)]/[1] tracking-[-0.045em] whitespace-nowrap">
            {figure}
          </b>
          <span className="mt-3 text-[18px] leading-[1.42]">{text}</span>
          <small className="mt-3 text-muted text-[14px]">{source}</small>
        </p>
      </div>
    </div>
  );
}
