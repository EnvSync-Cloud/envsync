import { useEffect, useEffectEvent, useRef } from "react";

import { useDashboard } from "@/components/dashboard/dashboard-context";
import { count, Diff } from "@/components/dashboard/diff";
import { DashIcon, EnvMark, Status } from "@/components/dashboard/icons";
import { Btn, IconBtn } from "@/components/dashboard/parts/buttons";
import { Avatar } from "@/components/dashboard/parts/people";
import { type ChangeRequest, PEOPLE } from "@/content/dashboard";
import { cx } from "@/lib/cx";

const APPLY_MS = 900;

export function Request({
  request,
  named,
  sheet,
  onClose,
}: {
  request: ChangeRequest;
  named: boolean;
  sheet: boolean;
  onClose: () => void;
}) {
  const { statuses, setStatus, toast, go } = useDashboard();
  const { id, title, changes, note, closed } = request;
  const status = statuses[id];
  const article = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const open = status === "pending" || status === "applying";
  const untouched = status === request.status;

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (sheet) article.current?.focus({ preventScroll: true });
  }, [sheet]);

  const settle = (decision: "approved" | "rejected") => {
    setStatus(id, decision);
    // The buttons are gone now, so focus moves to what they were about.
    article.current?.focus({ preventScroll: true });
    toast(
      decision === "approved"
        ? {
            title: "Change request approved",
            text: `${count(changes)} applied to Production.`,
            done: true,
          }
        : { title: "Change request rejected", text: "Nothing changed.", done: true },
    );
  };

  const decide = (decision: "approved" | "rejected") => {
    if (statuses[id] === "applying") return;
    if (decision === "rejected") return settle(decision);
    setStatus(id, "applying");
    timer.current = setTimeout(() => settle(decision), APPLY_MS);
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (status !== "pending" || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
      return;
    if (event.key === "a") decide("approved");
    if (event.key === "r") decide("rejected");
  });

  // The two letters work while focus is anywhere in the window, never on the rest of the page.
  useEffect(() => {
    const frame = article.current?.closest("[data-dashboard]");
    const listen = (event: Event) => onKey(event as KeyboardEvent);
    frame?.addEventListener("keydown", listen);
    return () => frame?.removeEventListener("keydown", listen);
  }, []);

  return (
    <div
      data-sheet={sheet || undefined}
      className={cx(
        "min-w-0 overflow-y-auto phone:absolute phone:inset-0 phone:z-10 phone:flex-col phone:justify-end phone:overflow-hidden phone:bg-[light-dark(rgb(20_20_20/0.28),rgb(0_0_0/0.62))]",
        sheet ? "phone:flex" : "phone:hidden",
      )}
      onClick={(event) => event.target === event.currentTarget && onClose()}
      onKeyDown={(event) => event.key === "Escape" && onClose()}
    >
      <div className="contents phone:flex phone:max-h-full phone:animate-[toast-in_0.4s_var(--ease-settle)] phone:flex-col phone:rounded-t-panel phone:bg-dash-surface">
        <div className="hidden min-h-12 flex-none items-center gap-2 border-b border-dash-line p-2 pl-4 phone:flex">
          <p className="flex-1 text-[14px] font-medium">Request</p>
          <IconBtn icon="close" label="Close" onClick={onClose} />
        </div>
        <article
          ref={article}
          tabIndex={-1}
          aria-label={title}
          className="grid min-h-full max-w-190 grid-rows-[repeat(3,auto)] content-start gap-5 px-6 pt-6 outline-none phone:min-h-0 phone:overflow-y-auto phone:px-4 phone:pt-4"
        >
          <header className="grid justify-items-start gap-2">
            <Status status={status} named />
            <h4 className="font-medium text-[18px] leading-[1.3] tracking-[-0.01em] wrap-anywhere">
              {title}
            </h4>
            <p className="flex flex-wrap items-center gap-2 text-dash-soft">
              <Avatar name={request.by} className="bg-dash-press" />
              <span>
                {request.by}{" "}
                {request.through && (
                  <>
                    through <b className="font-medium text-dash-text">{request.through}</b>{" "}
                  </>
                )}
                asked {request.asked}
              </span>
            </p>
            <p className="flex flex-wrap items-center gap-2">
              {named && (
                <>
                  <button
                    type="button"
                    disabled={request.project !== "storefront"}
                    onClick={() => go("storefront-overview")}
                    className="cursor-pointer underline decoration-dash-line-strong underline-offset-3 disabled:cursor-default"
                  >
                    {request.project}
                  </button>
                  <DashIcon name="next" className="size-3.5 text-dash-soft" />
                </>
              )}
              {request.from && (
                <>
                  <EnvMark env={request.from} />
                  {request.from}
                  <DashIcon name="next" className="size-3.5 text-dash-soft" />
                </>
              )}
              <EnvMark env="Production" />
              Production
            </p>
          </header>
          <p className="max-w-[64ch] wrap-anywhere">{request.message}</p>
          {note && untouched && (
            <div
              className={cx(
                "flex items-center gap-3 rounded-control px-3 py-2",
                note.tone === "bad"
                  ? "bg-dash-bad-wash"
                  : "bg-dash-surface inset-ring inset-ring-dash-line",
              )}
            >
              <DashIcon
                name={note.tone === "bad" ? "reject" : "agent"}
                className={cx(
                  "mt-px size-4 self-start",
                  note.tone === "bad" ? "text-dash-bad" : "text-dash-soft",
                )}
              />
              <p className="min-w-0 flex-1 wrap-anywhere">{note.text}</p>
              {note.again && <Btn onClick={() => decide("approved")}>Retry apply</Btn>}
            </div>
          )}
          <section>
            <h5 className="mb-2 font-medium">{count(changes)}</h5>
            <Diff changes={changes} />
          </section>
          {!open && (untouched ? closed : true) && (
            <p className="text-dash-soft">
              {untouched
                ? closed
                : `${status === "approved" ? "Approved" : "Rejected"} by ${PEOPLE.priya}, Just now`}
            </p>
          )}
          {open && (
            <footer className="sticky bottom-0 mt-auto flex flex-wrap items-center gap-2 border-t border-dash-line bg-dash py-3 phone:bg-dash-surface phone:[&>button]:flex-1">
              {status === "applying" ? (
                <Btn look="main" aria-busy>
                  Applying…
                </Btn>
              ) : (
                <Btn look="main" icon="approve" keys="A" onClick={() => decide("approved")}>
                  Approve
                </Btn>
              )}
              <Btn
                icon="reject"
                keys="R"
                disabled={status === "applying"}
                onClick={() => decide("rejected")}
              >
                Reject
              </Btn>
            </footer>
          )}
        </article>
      </div>
    </div>
  );
}
