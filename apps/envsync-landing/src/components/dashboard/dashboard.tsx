import {
  startTransition,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { DashIcon } from "@/components/dashboard/icons";
import { DashboardContext, type Toast } from "@/components/dashboard/dashboard-context";
import { Letter } from "@/components/dashboard/parts/badges";
import { Btn, IconBtn } from "@/components/dashboard/parts/buttons";
import { loadScreens, SCREENS } from "@/components/dashboard/screens";
import { Sidebar } from "@/components/dashboard/sidebar";
import { type DashboardView, requestsOf, VIEWS } from "@/components/dashboard/views";
import { AGENT_ASKS, REQUESTS, type RequestStatus } from "@/content/dashboard";
import { announce } from "@/lib/announce";
import { cx } from "@/lib/cx";

const TOAST_MS = 5000;
const NARROW = 820;
const UNTOUCHED: Record<string, RequestStatus> = Object.fromEntries([
  ...REQUESTS.map(({ id, status }) => [id, status]),
  ...AGENT_ASKS.map(({ id }) => [id, "pending"]),
]);

/** These lay out their own scrolling inside the page. */
const FILLS: DashboardView[] = ["storefront-approvals", "requests", "assistant"];

/**
 * The product's dashboard with sample data, drawn to the same measurements.
 * It works, but nothing it does leaves the page. Its layout follows the width
 * of the window it sits in (`phone:` and `slim:`), not the width of the screen.
 */
export function Dashboard({
  start,
  narrowStart,
  className,
}: {
  start: DashboardView;
  narrowStart?: DashboardView;
  className?: string;
}) {
  const [view, setView] = useState(start);
  const [statuses, setStatuses] = useState(UNTOUCHED);
  const [toast, setToast] = useState<Toast & { id: number }>();
  const [menu, setMenu] = useState(false);
  const frame = useRef<HTMLElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const toasts = useRef(0);

  const { level, name, count, actions = [] } = VIEWS[view];
  const inProject = level === "project";
  const pendingIn = (project?: string) =>
    requestsOf(project).filter(({ id }) => ["pending", "applying"].includes(statuses[id])).length;
  const counts = {
    "storefront-approvals": pendingIn("storefront"),
    requests: pendingIn(),
    agents: AGENT_ASKS.filter(({ id }) => statuses[id] === "pending").length,
  };
  const headed =
    view === "storefront-approvals"
      ? counts["storefront-approvals"]
      : view === "requests"
        ? counts.requests + Number(statuses.push === "failed")
        : count;

  // The server cannot know how wide the window will be, so this waits for the browser.
  useLayoutEffect(() => {
    if (narrowStart && frame.current && frame.current.clientWidth <= NARROW) setView(narrowStart);
  }, [narrowStart]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(undefined), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (menu) drawer.current?.focus();
  }, [menu]);

  const closeMenu = () => {
    setMenu(false);
    opener.current?.focus();
  };

  const state = useMemo(() => {
    const show = (message: Toast) => {
      toasts.current += 1;
      setToast({ ...message, id: toasts.current });
      announce(message.text ? `${message.title}. ${message.text}` : message.title);
    };
    return {
      statuses,
      go: (next: DashboardView) => {
        // Keeps the current screen up if the next one is still on its way.
        startTransition(() => setView(next));
        setMenu(false);
        page.current?.scrollTo(0, 0);
        announce(VIEWS[next].name);
      },
      toast: show,
      later: () =>
        show({ title: "This is a sample", text: "That part works once you have an account." }),
      setStatus: (id: string, status: RequestStatus) =>
        setStatuses((all) => ({ ...all, [id]: status })),
    };
  }, [statuses]);

  const sidebar = <Sidebar view={view} counts={counts} />;

  return (
    <DashboardContext value={state}>
      <section
        ref={frame}
        data-dashboard
        // Reaching for the window is the first sign that another screen may be opened.
        onPointerEnter={loadScreens}
        onFocus={loadScreens}
        aria-label="EnvSync dashboard with sample data. You can click through it."
        className={cx(
          "@container/dash relative h-[clamp(620px,70vh,800px)] overflow-hidden rounded-t-panel border border-b-0 border-line bg-dash text-left font-dash text-[13px]/[1.45] text-dash-text shadow-[0_14px_44px_var(--window-shade)] max-md:h-140 max-md:rounded-t-card",
          className,
        )}
      >
        <div className="relative flex h-full [--control:32px] [--row:36px] phone:flex-col phone:[--control:44px] phone:[--row:48px] pointer-coarse:[--control:44px] pointer-coarse:[--row:48px]">
          <p className="hidden h-[27px] flex-none border-b border-dash-line text-center text-[12px]/[26px] text-dash-soft phone:block">
            Sample data
          </p>
          <aside
            inert={menu}
            className="w-59 flex-none overflow-hidden border-r border-dash-line phone:hidden"
          >
            {sidebar}
          </aside>

          <div inert={menu} className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
            <header className="flex h-12 flex-none items-center gap-2 border-b border-dash-line px-5 phone:h-14 phone:px-4">
              <button
                ref={opener}
                type="button"
                aria-label="Open the menu"
                aria-expanded={menu}
                onClick={() => setMenu(true)}
                className="-ml-3 hidden size-(--control) flex-none cursor-pointer place-items-center rounded-control text-dash-soft phone:grid"
              >
                <DashIcon name="menu" />
              </button>
              <div className="flex min-w-0 flex-1 items-center gap-1">
                {inProject && (
                  <>
                    <button
                      type="button"
                      aria-label="storefront, switch project"
                      onClick={() => state.go("projects")}
                      className="-ml-1 flex h-(--control) max-w-75 min-w-0 cursor-pointer items-center gap-2 rounded-control px-1 hover:bg-dash-hover phone:max-w-[44cqw]"
                    >
                      <Letter>storefront</Letter>
                      <span className="truncate">storefront</span>
                      <DashIcon name="switch" className="size-3.5 text-dash-soft" />
                    </button>
                    <DashIcon name="next" className="size-3.5 text-dash-soft" />
                  </>
                )}
                {level === "settings" && (
                  <>
                    <span className="text-dash-soft phone:hidden">Settings</span>
                    <DashIcon name="next" className="size-3.5 text-dash-soft phone:hidden" />
                  </>
                )}
                <h3
                  className={cx(
                    "truncate text-[13px] leading-[1.4] tracking-normal phone:text-[15px]",
                    headed === undefined && "min-w-15",
                  )}
                >
                  {name}
                </h3>
                {headed !== undefined && (
                  <span className="ml-0.5 text-dash-soft tabular-nums">{headed}</span>
                )}
              </div>
              <div className="flex flex-none items-center gap-2">
                {(view === "storefront-secrets" || view === "storefront-variables") && (
                  <IconBtn icon="more" label="More" onClick={state.later} />
                )}
                {actions.map(({ name: action, icon, main, keys, wide, to }) => (
                  <Btn
                    key={action}
                    look={main ? "main" : "line"}
                    icon={icon}
                    keys={keys}
                    collapses
                    className={wide ? "phone:hidden" : ""}
                    onClick={() => (to ? state.go(to) : state.later())}
                  >
                    {action}
                  </Btn>
                ))}
              </div>
            </header>
            <div
              ref={page}
              data-dash-page
              className={cx(
                "flex min-h-0 flex-1 flex-col [scrollbar-color:var(--color-dash-line)_transparent] [scrollbar-width:thin]",
                FILLS.includes(view) ? "overflow-hidden" : "overflow-auto",
              )}
            >
              <Suspense>{SCREENS[view]}</Suspense>
            </div>
          </div>

          {menu && (
            <div
              className="absolute inset-0 z-10 flex animate-[fade-in_0.2s] bg-[light-dark(rgb(20_20_20/0.28),rgb(0_0_0/0.62))]"
              onClick={(event) => event.target === event.currentTarget && closeMenu()}
              onKeyDown={(event) => event.key === "Escape" && closeMenu()}
            >
              <div
                ref={drawer}
                role="dialog"
                aria-label="Dashboard menu"
                tabIndex={-1}
                className="h-full w-[min(300px,86%)] bg-dash shadow-[1px_0_0_var(--color-dash-line)] outline-none"
              >
                {sidebar}
              </div>
            </div>
          )}

          {toast && (
            <div
              key={toast.id}
              className="absolute right-4 bottom-4 z-20 flex w-[min(356px,calc(100%-32px))] animate-[toast-in_0.35s_var(--ease-settle)] items-center gap-3 rounded-card bg-dash-raised py-3 pr-2 pl-4 phone:in-[[data-dashboard]:has([data-sheet])]:top-15 phone:in-[[data-dashboard]:has([data-sheet])]:bottom-auto shadow-[0_12px_32px_-8px_rgb(0_0_0/0.4)] inset-ring inset-ring-dash-line"
            >
              <DashIcon
                name={toast.done ? "approve" : "agent"}
                className={cx("size-4", toast.done ? "text-dash-good" : "text-dash-soft")}
              />
              <p className="min-w-0 flex-1">
                <b className="block font-medium">{toast.title}</b>
                {toast.text && <span className="text-dash-soft">{toast.text}</span>}
              </p>
              <IconBtn icon="close" label="Dismiss" onClick={() => setToast(undefined)} />
            </div>
          )}
        </div>
      </section>
    </DashboardContext>
  );
}
