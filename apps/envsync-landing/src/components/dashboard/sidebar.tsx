import type { ReactNode } from "react";

import type { DashIconName } from "@/components/dashboard/icon-paths";
import { DashIcon } from "@/components/dashboard/icons";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { IconBtn, Keys } from "@/components/dashboard/parts/buttons";
import { Avatar } from "@/components/dashboard/parts/people";
import { SMALL } from "@/components/dashboard/parts/styles";
import {
  type DashboardView,
  ORGANIZATION_LINKS,
  PROJECT_LINKS,
  SETTINGS_LINKS,
  VIEWS,
} from "@/components/dashboard/views";
import { LINKS } from "@/content/links";
import { PEOPLE } from "@/content/dashboard";
import { cx } from "@/lib/cx";

const ROW =
  "flex h-(--control) w-full flex-none cursor-pointer items-center gap-2 rounded-control px-2 text-left transition-colors duration-100 focus-visible:-outline-offset-2";
const QUIET = "text-dash-soft hover:bg-dash-hover hover:text-dash-text";
const LIFTED = "hover:bg-dash-hover hover:text-dash-text";

function Item({
  icon,
  name,
  count,
  current,
  onClick,
}: {
  icon: DashIconName;
  name: string;
  count?: number;
  current?: boolean;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        aria-current={current ? "page" : undefined}
        onClick={onClick}
        className={cx(ROW, current ? "bg-dash-press font-medium text-dash-text" : QUIET)}
      >
        <DashIcon name={icon} />
        <span className="flex-1 truncate">{name}</span>
        {!!count && <span className={`${SMALL} font-normal tabular-nums`}>{count}</span>}
      </button>
    </li>
  );
}

/** A group with a name stands on its own; one without gets a line above it. */
const Group = ({
  name,
  ruled,
  children,
}: {
  name?: string;
  ruled?: boolean;
  children: ReactNode;
}) => (
  <div className={ruled ? "border-t border-dash-line pt-3" : ""}>
    {name && <p className={`${SMALL} h-6 truncate px-2 leading-6 phone:h-11`}>{name}</p>}
    <ul aria-label={name} className="grid gap-0.5 phone:gap-0">
      {children}
    </ul>
  </div>
);

const Back = ({ name, onClick }: { name: string; onClick: () => void }) => (
  <button type="button" onClick={onClick} className={`${ROW} ${LIFTED} font-medium`}>
    <DashIcon name="back" className="size-4 text-dash-soft" />
    {name}
  </button>
);

/** Every link the product has at this level. `counts` are the numbers that change as you click. */
export function Sidebar({
  view,
  counts,
}: {
  view: DashboardView;
  counts: Partial<Record<DashboardView, number>>;
}) {
  const { go, later } = useDashboard();
  const { level } = VIEWS[view];

  const link = (id: DashboardView) => (
    <Item
      key={id}
      icon={VIEWS[id].icon}
      name={VIEWS[id].name}
      count={counts[id]}
      current={id === view}
      onClick={() => go(id)}
    />
  );

  return (
    <div className="flex h-full min-w-59 flex-col gap-2 p-2">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={later}
          className={`${ROW} ${LIFTED} w-auto! min-w-0 flex-1! font-medium`}
        >
          <svg viewBox="0 0 32 32" aria-hidden="true" className="size-5 flex-none">
            <path
              d="M25.87 12.41A10.5 10.5 0 1 1 19.59 6.13"
              fill="none"
              stroke="var(--color-accent)"
              strokeWidth={5}
              strokeLinecap="round"
            />
            <circle cx="16" cy="16" r="4.1" fill="currentColor" />
          </svg>
          <span className="truncate">Kettle Studio</span>
          <DashIcon name="switch" className="ml-auto size-4 text-dash-soft" />
        </button>
        <IconBtn icon="bell" label="Notifications, 2 unread" onClick={later}>
          <i className="absolute top-[5px] right-[5px] size-1.5 rounded-full bg-dash-good shadow-[0_0_0_2px_var(--color-dash)]" />
        </IconBtn>
      </div>

      <button
        type="button"
        onClick={later}
        className={`${ROW} bg-dash-surface text-dash-soft inset-ring inset-ring-dash-edge hover:inset-ring-dash-soft`}
      >
        <DashIcon name="search" />
        <span className="flex-1">Search or jump to…</span>
        <Keys label="⌘K" />
      </button>

      <nav
        aria-label="Dashboard"
        className="-mx-2 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 pt-0.5 pb-2 [scrollbar-color:var(--color-dash-line)_transparent] [scrollbar-width:thin]"
      >
        {level === "project" && (
          <>
            <Back name="All projects" onClick={() => go("projects")} />
            {PROJECT_LINKS.map((views, index) => (
              <Group key={views[0]} ruled={index > 0}>
                {views.map(link)}
              </Group>
            ))}
          </>
        )}
        {level === "organization" && (
          <>
            {ORGANIZATION_LINKS.map(({ name, links }) => (
              <Group key={name ?? "work"} name={name} ruled={!!name}>
                {links.map((to) =>
                  typeof to === "string" ? (
                    link(to)
                  ) : (
                    <Item key={to.name} {...to} onClick={later} />
                  ),
                )}
              </Group>
            ))}
            <button type="button" onClick={() => go("workloads")} className={`${ROW} ${QUIET}`}>
              <DashIcon name="settings" />
              <span className="flex-1 truncate">Organization settings</span>
              <DashIcon name="next" />
            </button>
          </>
        )}
        {level === "settings" && (
          <>
            <Back name="Back to projects" onClick={() => go("projects")} />
            {SETTINGS_LINKS.map(({ name, items }) => (
              <Group key={name} name={name}>
                {items.map((item) => (
                  <Item
                    key={item.name}
                    icon={item.icon}
                    name={item.name}
                    count={item.count}
                    current={!!item.view && item.view === view}
                    onClick={() => (item.view ? go(item.view) : later())}
                  />
                ))}
              </Group>
            ))}
          </>
        )}
      </nav>

      <div className="grid gap-0.5">
        <a
          href={LINKS.docs}
          target="_blank"
          rel="noopener"
          className={`${ROW} ${QUIET} mb-2 no-underline`}
        >
          <DashIcon name="docs" />
          <span className="flex-1">
            Docs<span className="sr-only">, opens in a new tab</span>
          </span>
          <DashIcon name="out" className="size-4 opacity-70" />
        </a>
        <button
          type="button"
          onClick={later}
          aria-label={`${PEOPLE.priya}, your menu`}
          className={`${ROW} ${LIFTED} h-auto! min-h-10 py-1`}
        >
          <Avatar name={PEOPLE.priya} big />
          <span className="grid min-w-0 flex-1 leading-[1.3]">
            <span className="truncate">{PEOPLE.priya}</span>
            <span className={`${SMALL} truncate`}>Org Admin</span>
          </span>
          <DashIcon name="switch" className="size-4 text-dash-soft" />
        </button>
      </div>
    </div>
  );
}
