import { useLocation, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { useHotkey } from "@/lib/hotkeys";
import { areaOf, projectPath } from "@/lib/nav";
import { mobileMenu } from "@/lib/signals";
import { useNarrow } from "@/lib/use-narrow";
import { useAccess, useProjectOrNull, useShell } from "@/lib/use-shell";

import { Button, IconButton } from "./button";
import { Sheet } from "./dialog";
import { Icon } from "./icon";
import { Menu } from "./menu";
import { Empty } from "./states";

type PageProps = {
  title: string;
  count?: number;
  note?: ReactNode;
  /** Buttons on the right of the bar. */
  actions?: ReactNode;
  /** Search, filters and view switches, above the content. */
  tools?: ReactNode;
  children?: ReactNode;
  allowed?: boolean;
  /** Says who can open the page, when this person can't. */
  needs?: string;
  /** A `Panel` for the open row. */
  side?: ReactNode;
  /** The content scrolls inside itself instead of with the page. */
  fill?: boolean;
};

export function Page(props: PageProps) {
  const { title, count, note, actions, tools, children, allowed = true, needs, side, fill } = props;
  const navigate = useNavigate();
  const project = useProjectOrNull();
  return (
    <div className="page" data-side={side && allowed ? "" : undefined}>
      <title>{[title, project?.name, "EnvSync"].filter(Boolean).join(", ")}</title>
      <Bar title={title} count={allowed ? count : undefined} actions={allowed && actions} />
      <div className="page-body">
        <main className="page-main" id="main" tabIndex={-1} data-fill={fill || undefined}>
          {allowed ? (
            <>
              {(note || tools) && (
                <div className="tools">
                  {note && <p className="page-note">{note}</p>}
                  {tools}
                </div>
              )}
              {children}
            </>
          ) : (
            <Empty
              icon="Policy"
              title="You don't have access to this"
              action={<Button onClick={() => navigate({ to: "/projects" })}>Back to projects</Button>}
            >
              {needs ?? "Ask an Org Admin to change your role."}
            </Empty>
          )}
        </main>
        {allowed && side}
      </div>
    </div>
  );
}

function Bar({ title, count, actions }: { title: string; count?: number; actions?: ReactNode }) {
  const project = useProjectOrNull();
  const settings = areaOf(useLocation({ select: (location) => location.pathname })) === "settings";
  return (
    <header className="bar">
      <IconButton icon="Menu" label="Open the menu" className="only-narrow" onClick={mobileMenu.send} />
      <div className="crumbs">
        {project && (
          <>
            <ProjectSwitch name={project.name} id={project.id} />
            <Icon name="Next" />
          </>
        )}
        {settings && (
          <>
            <span className="dim wide-only">Settings</span>
            <Icon name="Next" className="icon wide-only" />
          </>
        )}
        <h1>{title}</h1>
        {count != null && <span className="count">{count}</span>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}

export const LetterMark = ({ name, big }: { name: string; big?: boolean }) => (
  <span className="side-letter" data-big={big || undefined} aria-hidden="true">
    {[...name][0]?.toUpperCase()}
  </span>
);

const SHARED_PAGES = ["variables", "secrets", "environments", "approvals", "recovery", "access"];

function ProjectSwitch({ name, id }: { name: string; id: string }) {
  const { projects } = useShell();
  const can = useAccess();
  const navigate = useNavigate();
  const here = useLocation({ select: (location) => location.pathname.split("/")[3] ?? "" });
  const open = (next: (typeof projects)[number]) => {
    const stays = SHARED_PAGES.includes(here) && (here !== "secrets" || next.secrets);
    void navigate({ to: projectPath(next.id, stays ? here : "") });
  };
  return (
    <Menu
      label={`${name}, switch project`}
      className="switch-project"
      align="start"
      acts={[
        ...projects.map((one) => ({
          label: one.name,
          checked: one.id === id,
          run: () => open(one),
        })),
        { label: "All projects", icon: "Project", line: true, run: () => navigate({ to: "/projects" }) },
        can.projects && {
          label: "Create project",
          icon: "Plus",
          run: () => navigate({ to: "/projects", search: { create: true } }),
        },
      ]}
    >
      <LetterMark name={name} />
      <span title={name}>{name}</span>
      <Icon name="Pick" />
    </Menu>
  );
}

type PanelProps = {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** The title in plain words, for a screen reader. */
  name: string;
  actions?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
};

/** Details beside the list on a wide screen, and a sheet over it on a narrow one. */
export function Panel({ open, onClose, title, name, actions, children, footer }: PanelProps) {
  const narrow = useNarrow();
  useHotkey(
    "escape",
    () => {
      onClose();
      document.querySelector<HTMLElement>('[data-row][tabindex="0"]')?.focus({ preventScroll: true });
    },
    { when: () => open && !narrow },
  );
  const content = (
    <>
      <header className="sheet-top">
        {narrow ? <div className="panel-title">{title}</div> : <h2 className="panel-title">{title}</h2>}
        {actions}
        <IconButton icon="Close" label="Close" onClick={onClose} />
      </header>
      <div className="sheet-body">{children}</div>
      {footer && <footer className="panel-foot">{footer}</footer>}
    </>
  );
  if (narrow) {
    return (
      <Sheet open={open} onClose={onClose} side="bottom" label={name}>
        {content}
      </Sheet>
    );
  }
  if (!open) return null;
  return (
    <aside className="panel" aria-label={name}>
      {content}
    </aside>
  );
}

type SearchProps = { value: string; onChange: (value: string) => void; label: string };

export function Search({ value, onChange, label }: SearchProps) {
  return (
    <label className="search">
      <Icon name="Search" />
      <input
        type="search"
        id="page-search"
        value={value}
        placeholder={label}
        aria-label={label}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            if (value) event.stopPropagation();
            onChange("");
            event.currentTarget.blur();
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            document.querySelector<HTMLElement>('[data-row][tabindex="0"]')?.focus();
          }
        }}
      />
      {value ? (
        <button type="button" aria-label="Clear the search" onClick={() => onChange("")}>
          <Icon name="Close" />
        </button>
      ) : (
        <kbd className="keys" aria-hidden="true">
          /
        </kbd>
      )}
    </label>
  );
}
