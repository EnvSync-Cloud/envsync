import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { Icon } from "@/components/ui/icon";
import { IconButton, Keys } from "@/components/ui/button";
import { Sheet } from "@/components/ui/dialog";
import { Avatar, Kernel } from "@/components/ui/marks";
import { Menu, type MenuAct } from "@/components/ui/menu";
import { required, QuickForm } from "@/components/ui/quick-form";
import { createOrganization, switchOrganization } from "@/data/session.functions";
import { endBrowserSession } from "@/lib/sign-out";
import { leave } from "@/lib/leave";
import { areaOf, type Nav, type NavGroup, settingsHome } from "@/lib/nav";
import { joinAddress } from "@/lib/org-address";
import { finder, mobileMenu, notifications, shortcuts, tour } from "@/lib/signals";
import { useNarrow } from "@/lib/use-narrow";
import { usePreferences } from "@/lib/use-preferences";
import { useAccess, useAct, useConfig, useProjectOrNull, useShell } from "@/lib/use-shell";

import { useNotices } from "./notices";

const DOCS = "https://docs.envsync.cloud";

export function Sidebar({ nav }: { nav: Nav }) {
  const narrow = useNarrow();
  const [{ sidebar }] = usePreferences();
  const [open, setOpen] = useState(false);
  const path = useLocation({ select: (location) => location.pathname });
  mobileMenu.useSignal(() => setOpen(true));
  useEffect(() => setOpen(false), [path]);
  if (narrow) {
    return (
      <Sheet open={open} onClose={() => setOpen(false)} side="left" label="Menu" className="side-sheet">
        <Side nav={nav} />
      </Sheet>
    );
  }
  return (
    <aside className="sidebar" data-closed={!sidebar || undefined} inert={!sidebar}>
      <Side nav={nav} />
    </aside>
  );
}

const TITLES = { home: "Main", settings: "Settings" };

function Side({ nav }: { nav: Nav }) {
  const shell = useShell();
  const can = useAccess();
  const project = useProjectOrNull();
  const path = useLocation({ select: (location) => location.pathname });
  const area = areaOf(path);
  const back = useWayBack(path);
  const list = useRef<HTMLElement>(null);
  useEffect(() => {
    list.current?.querySelector("[aria-current=page]")?.scrollIntoView({ block: "nearest" });
  }, [path]);
  const backName = shell.projects.find((one) => back.startsWith(`/projects/${one.id}`))?.name;
  return (
    <div className="side">
      <OrganizationMenu />
      <button
        type="button"
        className="side-search"
        onClick={finder.send}
        aria-keyshortcuts="Control+K Meta+K"
      >
        <Icon name="Search" />
        <span>Search or jump to…</span>
        <Keys keys="mod+k" />
      </button>
      <nav ref={list} key={area} aria-label={area === "project" ? project?.name : TITLES[area]}>
        {area !== "home" && (
          <Link className="side-back" to={area === "settings" ? back : "/projects"}>
            <Icon name="Back" />
            <span>{area === "project" ? "All projects" : `Back to ${backName ?? "projects"}`}</span>
          </Link>
        )}
        {nav[area].map((group, index) => (
          <Group key={group.name ?? index} group={group} />
        ))}
        {area === "home" && (
          <div className="side-group">
            <Link className="side-link" to={settingsHome(can)}>
              <Icon name="Settings" />
              <span>Organization settings</span>
              <Icon name="Next" />
            </Link>
          </div>
        )}
      </nav>
      <div className="side-foot">
        <a className="side-link side-docs" href={DOCS} target="_blank" rel="noopener noreferrer">
          <Icon name="Docs" />
          <span>
            Docs<span className="sr-only">, opens in a new tab</span>
          </span>
          <Icon name="Away" />
        </a>
        <PersonMenu />
      </div>
    </div>
  );
}

/** The last page outside settings, so leaving settings goes back to it. */
function useWayBack(path: string) {
  const [back, setBack] = useState("/projects");
  const store = `envsync-back/${useShell().org.id}`;
  useEffect(() => {
    const saved = sessionStorage.getItem(store);
    if (!path.startsWith("/settings")) sessionStorage.setItem(store, path);
    else if (saved) setBack(saved);
  }, [path, store]);
  return back;
}

const Group = ({ group }: { group: NavGroup }) => (
  <div className="side-group">
    {group.name && (
      <p className="side-label" title={group.name}>
        {group.name}
      </p>
    )}
    <ul aria-label={group.name}>
      {group.items.map((item) => (
        <li key={item.to}>
          <Link to={item.to} activeOptions={{ exact: true, includeSearch: false }}>
            <Icon name={item.icon} />
            <span>{item.name}</span>
            {item.count ? <small>{item.count}</small> : null}
          </Link>
        </li>
      ))}
    </ul>
  </div>
);

function OrganizationMenu() {
  const { org, organizations } = useShell();
  const can = useAccess();
  const { hosted } = useConfig();
  const act = useAct();
  const navigate = useNavigate();
  const { unread } = useNotices();
  const [creating, setCreating] = useState(false);
  // A new document, so nothing that was loaded for one organization is left in another.
  const enter = (slug: string) => leave(joinAddress({ slug, path: "/projects" }));
  return (
    <div className="side-top">
      <Menu
        label={`${org.name}, organization menu`}
        className="side-org"
        align="start"
        acts={[
          { label: "All projects", icon: "Project", run: () => navigate({ to: "/projects" }) },
          {
            label: "Organization settings",
            icon: "Settings",
            run: () => navigate({ to: settingsHome(can) }),
          },
          can.people && {
            label: "Invite someone",
            icon: "Mail",
            run: () => navigate({ to: "/settings/users", search: { create: true } }),
          },
          ...organizations.map(
            (one, index): MenuAct => ({
              label: one.current ? one.name : `Switch to ${one.name}`,
              checked: one.current,
              line: index === 0,
              run: async () => {
                if (one.current) return;
                await act(
                  async () => {
                    await switchOrganization({ data: one.id });
                    await enter(one.slug);
                  },
                  { failed: `Couldn't switch to ${one.name}` },
                );
              },
            }),
          ),
          hosted && { label: "Create organization", icon: "Plus", run: () => setCreating(true) },
        ]}
      >
        <Kernel />
        <span title={org.name}>{org.name}</span>
        <Icon name="Pick" />
      </Menu>
      <span className="bell" data-on={unread ? "" : undefined}>
        <IconButton
          icon="Alert"
          label={unread ? `Notifications, ${unread} unread` : "Notifications"}
          onClick={notifications.send}
        />
      </span>
      <QuickForm
        open={creating}
        onClose={() => setCreating(false)}
        title="Create organization"
        note="It has its own projects, people and plan. You become its admin."
        submit="Create organization"
        start={() => ({ name: "" })}
        fields={[{ id: "name", label: "Name", check: required("name", "Give it a name.") }]}
        onSave={async ({ name }) =>
          (await act(async () => enter(await createOrganization({ data: name.trim() })))) !== false
        }
      />
    </div>
  );
}

function PersonMenu() {
  const { me, role } = useShell();
  const can = useAccess();
  const navigate = useNavigate();
  const [{ theme }, setPreferences] = usePreferences();
  const look = (value: typeof theme, label: string): MenuAct => ({
    label,
    icon: value === "light" ? "Sun" : value === "dark" ? "Moon" : "Device",
    checked: theme === value,
    run: () => setPreferences({ theme: value }),
  });
  return (
    <Menu
      label={`${me.name}, your menu`}
      className="side-me"
      align="start"
      acts={[
        { label: "Account", icon: "Human sponsor", run: () => navigate({ to: "/settings/account" }) },
        {
          label: "Organization settings",
          icon: "Settings",
          run: () => navigate({ to: settingsHome(can) }),
        },
        { label: "Take the tour", icon: "Show", run: tour.send },
        { label: "Keyboard shortcuts", icon: "Keyboard", keys: "?", run: shortcuts.send },
        { ...look("system", "Match my device"), line: true },
        look("light", "Light"),
        look("dark", "Dark"),
        {
          label: "Sign out",
          icon: "Out",
          line: true,
          run: async () => location.assign(await endBrowserSession()),
        },
      ]}
    >
      <Avatar name={me.name} picture={me.picture} />
      <span>
        <span>{me.name}</span>
        <small>{role.name}</small>
      </span>
      <Icon name="Pick" />
    </Menu>
  );
}
