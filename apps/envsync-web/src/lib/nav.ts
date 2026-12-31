import type { IconName } from "@/components/ui/icon";
import type { Project, Shell } from "@/data/session.functions";

import { type Access, accessOf } from "./access";

export type NavItem = {
  to: string;
  name: string;
  icon: IconName;
  count?: number;
  /** The letter that follows `g`. */
  go?: string;
};
export type NavGroup = { name?: string; items: NavItem[] };

export type NavPlace = "project" | "organization" | "security" | "connections";
/** A page an edition adds. It goes at the end of its group unless `first` or `after` says otherwise. */
export type ExtraPage = Omit<NavItem, "count"> & {
  place: NavPlace;
  /** Before the pages every edition has, in the order the pages are listed. */
  first?: boolean;
  /** The address of the page it follows. */
  after?: string;
  show: (can: Access, project: Project | null) => boolean;
};

export type NavArea = "home" | "project" | "settings";
export type Nav = Record<NavArea, NavGroup[]>;

export const projectPath = (id: string, page = "") => `/projects/${id}${page && `/${page}`}`;

export function areaOf(path: string): NavArea {
  if (path.startsWith("/settings")) return "settings";
  return /^\/projects\/[^/]+/.test(path) ? "project" : "home";
}

const groups = (...list: (NavGroup | false)[]) =>
  list.filter((group): group is NavGroup => group !== false && group.items.length > 0);
const items = (...list: (NavItem | false)[]) => list.filter((item): item is NavItem => !!item);

export function buildNav(shell: Shell, project: Project | null, extras: readonly ExtraPage[]): Nav {
  const can = accessOf(shell);
  const pending = shell.requests.filter((request) => request.status === "pending");
  const add = (place: NavPlace, list: NavItem[]) => {
    const before: NavItem[] = [];
    const all = [...list];
    for (const { place: where, first, after, show, ...item } of extras) {
      if (where !== place || !show(can, project)) continue;
      const to = place === "project" && project ? projectPath(project.id, item.to) : item.to;
      const at = after ? all.findIndex((one) => one.to === after) : -1;
      if (first) before.push({ ...item, to });
      else all.splice(at < 0 ? all.length : at + 1, 0, { ...item, to });
    }
    return [...before, ...all];
  };
  const inProject = (page: string) => projectPath(project?.id ?? "", page);

  return {
    home: groups(
      {
        items: items(
          { to: "/projects", name: "Projects", icon: "Overview", go: "p" },
          can.requests && {
            to: "/requests",
            name: "Change Requests",
            icon: "Request access",
            count: pending.length,
            go: "c",
          },
          can.audit && { to: "/activity", name: "Activity", icon: "Audit log", go: "l" },
        ),
      },
      {
        name: "Agents",
        items: items(
          can.admin &&
            can.has("agentic_vault") && { to: "/agents", name: "Agent Access", icon: "Agent", go: "t" },
          can.has("mcp_server") && { to: "/mcp", name: "MCP Agents", icon: "Integration" },
          can.has("agent_chat") && { to: "/threads", name: "Threads", icon: "Chat" },
          can.has("agent_chat") && { to: "/ai-providers", name: "AI Providers", icon: "Forward" },
        ),
      },
    ),
    project: project
      ? groups(
          {
            items: items(
              { to: inProject(""), name: "Overview", icon: "Overview", go: "o" },
              { to: inProject("variables"), name: "Variables", icon: "Variable", go: "v" },
              project.secrets && { to: inProject("secrets"), name: "Secrets", icon: "Secret", go: "s" },
              { to: inProject("environments"), name: "Environments", icon: "Environment", go: "e" },
            ),
          },
          { items: add("project", []) },
          {
            items: items(
              can.requests && {
                to: inProject("approvals"),
                name: "Approvals",
                icon: "Approved",
                count: pending.filter((request) => request.projectId === project.id).length,
                go: "a",
              },
              can.recovery && { to: inProject("recovery"), name: "Recovery", icon: "Rollback", go: "r" },
              can.projects && { to: inProject("access"), name: "Access", icon: "Human sponsor" },
              (can.edit || can.keys) && { to: inProject("settings"), name: "Settings", icon: "Settings" },
            ),
          },
        )
      : [],
    settings: groups(
      { name: "You", items: [{ to: "/settings/account", name: "Account", icon: "Human sponsor" }] },
      {
        name: shell.org.name,
        items: add(
          "organization",
          items(can.admin && { to: "/settings/organization", name: "General", icon: "Settings" }),
        ),
      },
      {
        name: "People",
        items: items(
          can.view && { to: "/settings/users", name: "Users", icon: "Human sponsor", go: "u" },
          can.view && { to: "/settings/teams", name: "Teams", icon: "Team" },
          can.roles && { to: "/settings/roles", name: "Roles", icon: "Policy" },
        ),
      },
      {
        name: "Sign-in and security",
        items: add(
          "security",
          items(
            can.admin &&
              can.has("agentic_vault") && { to: "/settings/features", name: "Features", icon: "Filter" },
            can.edit && { to: "/settings/command-line", name: "Command Line", icon: "CLI" },
          ),
        ),
      },
      {
        name: "Keys and connections",
        items: add(
          "connections",
          items(
            can.keys && { to: "/settings/api-keys", name: "API Keys", icon: "Key" },
            { to: "/settings/webhooks", name: "Webhooks", icon: "Webhook" },
            can.certificates && {
              to: "/settings/certificates",
              name: "Certificates",
              icon: "Certificate",
            },
            can.certificates && { to: "/settings/gpg-keys", name: "GPG Keys", icon: "Device" },
          ),
        ),
      },
    ),
  };
}

export const allItems = (nav: Nav) => Object.values(nav).flat().flatMap((group) => group.items);
export const settingsHome = (can: Access) => {
  if (can.admin) return "/settings/organization";
  return can.view ? "/settings/users" : "/settings/account";
};
