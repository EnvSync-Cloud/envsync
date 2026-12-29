import { useRef, useState } from "react";

import { useDashboard } from "@/components/dashboard/dashboard-context";
import { count } from "@/components/dashboard/diff";
import { Status } from "@/components/dashboard/icons";
import { Segments } from "@/components/dashboard/parts/controls";
import { Tools } from "@/components/dashboard/parts/layout";
import { SMALL } from "@/components/dashboard/parts/styles";
import { Request } from "@/components/dashboard/request";
import { requestsOf } from "@/components/dashboard/views";
import type { ChangeRequest } from "@/content/dashboard";

type Tab = "waiting" | "decided" | "all";

export function Requests({ project }: { project?: string }) {
  const { statuses } = useDashboard();
  const [tab, setTab] = useState<Tab>("waiting");
  const requests = requestsOf(project);
  const waits = ({ id }: ChangeRequest) => ["pending", "applying", "failed"].includes(statuses[id]);

  // The list is fixed when a tab opens, so a request does not vanish while you are reading it.
  const listFor = (next: Tab) =>
    requests
      .filter((request) => next === "all" || waits(request) === (next === "waiting"))
      .map(({ id }) => id);
  const [ids, setIds] = useState(() => listFor("waiting"));
  const [open, setOpen] = useState(ids[0]);
  // Only seen in a narrow window, where the request opens over the list instead of beside it.
  const [sheet, setSheet] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const request = requests.find(({ id }) => id === open);

  const closeSheet = () => {
    if (!sheet) return;
    setSheet(false);
    list.current?.querySelector<HTMLElement>("[aria-current]")?.focus({ preventScroll: true });
  };
  const waiting = requests.filter(waits).length;

  return (
    <>
      <Tools>
        <Segments
          label="Show"
          value={tab}
          onChange={(id) => {
            const next = id as Tab;
            const list = listFor(next);
            setTab(next);
            setIds(list);
            setOpen(list[0]);
          }}
          items={[
            { id: "waiting", name: "Waiting", count: waiting },
            { id: "decided", name: "Decided", count: requests.length - waiting },
            { id: "all", name: "All" },
          ]}
        />
      </Tools>
      {request ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(280px,380px)_minmax(0,1fr)] border-t border-dash-line phone:block phone:border-t-0">
          <ul
            ref={list}
            aria-label="Requests"
            className="overflow-y-auto border-r border-dash-line phone:border-r-0"
          >
            {ids.map((id) => {
              const item = requests.find((other) => other.id === id);
              if (!item) return null;
              return (
                <li key={id}>
                  <button
                    type="button"
                    aria-current={id === open ? "true" : undefined}
                    onClick={() => {
                      setOpen(id);
                      setSheet(true);
                    }}
                    className="grid min-h-14 w-full cursor-pointer grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-4 border-b border-dash-line px-5 py-2 text-left hover:bg-dash-hover focus-visible:-outline-offset-2 aria-[current]:bg-dash-press phone:grid-cols-[18px_minmax(0,1fr)] phone:content-center phone:gap-x-3"
                  >
                    <span className="flex self-start pt-0.5">
                      <Status status={statuses[id]} />
                    </span>
                    <span className="grid min-w-0">
                      <span className="truncate">{item.title}</span>
                      <span className={`${SMALL} truncate`}>
                        {!project && `${item.project}, `}Production, {count(item.changes)}
                      </span>
                    </span>
                    <span className={`${SMALL} self-start pt-px tabular-nums phone:hidden`}>
                      {item.asked}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <Request
            key={request.id}
            request={request}
            named={!project}
            sheet={sheet}
            onClose={closeSheet}
          />
        </div>
      ) : (
        <Nothing waiting={tab === "waiting"} />
      )}
    </>
  );
}

const Nothing = ({ waiting }: { waiting: boolean }) => (
  <div className="m-auto grid min-h-65 max-w-100 place-content-center gap-2 px-5 py-12 text-center">
    <h4 className="font-medium text-[15px]">
      {waiting ? "Nothing is waiting" : "Nothing decided yet"}
    </h4>
    <p className="text-dash-soft">Changes to protected environments show up here.</p>
  </div>
);
