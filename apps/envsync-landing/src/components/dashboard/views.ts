import type { DashIconName } from "@/components/dashboard/icon-paths";
import { REQUESTS, SECRETS, VARIABLES } from "@/content/dashboard";

export type DashboardView =
  | `storefront-${
      | "overview"
      | "variables"
      | "secrets"
      | "environments"
      | "integrations"
      | "rotation"
      | "dynamic"
      | "approvals"
      | "recovery"
      | "access"
      | "settings"}`
  | "projects"
  | "requests"
  | "activity"
  | "agents"
  | "gateway"
  | "assistant"
  | "workloads";

interface Action {
  name: string;
  icon: DashIconName;
  main?: boolean;
  keys?: string;
  wide?: boolean;
  to?: DashboardView;
}

interface View {
  level: "project" | "organization" | "settings";
  name: string;
  icon: DashIconName;
  count?: number;
  actions?: Action[];
}

const add = (name: string, keys?: string): Action => ({ name, icon: "add", main: true, keys });

export const VIEWS: Record<DashboardView, View> = {
  "storefront-overview": {
    level: "project",
    name: "Overview",
    icon: "overview",
    actions: [
      { name: "Recovery", icon: "recovery", wide: true, to: "storefront-recovery" },
      add("Add secret"),
    ],
  },
  "storefront-variables": {
    level: "project",
    name: "Variables",
    icon: "variables",
    count: VARIABLES.length,
    actions: [add("Add variable", "C")],
  },
  "storefront-secrets": {
    level: "project",
    name: "Secrets",
    icon: "secrets",
    count: SECRETS.length,
    actions: [add("Add secret", "C")],
  },
  "storefront-environments": {
    level: "project",
    name: "Environments",
    icon: "environments",
    count: 3,
    actions: [add("New environment")],
  },
  "storefront-integrations": {
    level: "project",
    name: "Integrations",
    icon: "integrations",
    count: 3,
    actions: [add("Add a place", "C")],
  },
  "storefront-rotation": {
    level: "project",
    name: "Rotation",
    icon: "rotation",
    count: 2,
    actions: [add("Rotate a secret", "C")],
  },
  "storefront-dynamic": {
    level: "project",
    name: "Temporary Passwords",
    icon: "passwords",
    count: 1,
    actions: [add("Add database", "C")],
  },
  "storefront-approvals": {
    level: "project",
    name: "Approvals",
    icon: "approve",
    actions: [{ name: "Create request", icon: "add", keys: "C" }],
  },
  "storefront-recovery": { level: "project", name: "Recovery", icon: "recovery" },
  "storefront-access": {
    level: "project",
    name: "Access",
    icon: "person",
    count: 4,
    actions: [add("Grant access")],
  },
  "storefront-settings": { level: "project", name: "Settings", icon: "settings" },
  projects: {
    level: "organization",
    name: "Projects",
    icon: "overview",
    count: 4,
    actions: [add("Create project", "C")],
  },
  requests: { level: "organization", name: "Change Requests", icon: "requests" },
  activity: {
    level: "organization",
    name: "Activity",
    icon: "activity",
    count: 100,
    actions: [
      { name: "Check the log", icon: "approve" },
      { name: "Export as CSV", icon: "export" },
    ],
  },
  agents: {
    level: "organization",
    name: "Access Groups",
    icon: "agent",
    actions: [add("Create Access Group", "C")],
  },
  gateway: {
    level: "organization",
    name: "AI Providers",
    icon: "gateway",
    actions: [add("Connect a provider")],
  },
  assistant: {
    level: "organization",
    name: "Threads",
    icon: "assistant",
    actions: [{ name: "Models", icon: "settings" }, add("New thread")],
  },
  workloads: {
    level: "settings",
    name: "Keyless Sign-In",
    icon: "cloud",
    count: 2,
    actions: [add("Add source")],
  },
};

export const PROJECT_LINKS: DashboardView[][] = [
  ["storefront-overview", "storefront-variables", "storefront-secrets", "storefront-environments"],
  ["storefront-integrations", "storefront-rotation", "storefront-dynamic"],
  ["storefront-approvals", "storefront-recovery", "storefront-access", "storefront-settings"],
];

/** A screen the product has and this sample only lists. */
export interface Unopened {
  name: string;
  icon: DashIconName;
  count?: number;
}

export const ORGANIZATION_LINKS: { name?: string; links: (DashboardView | Unopened)[] }[] = [
  { links: ["projects", "requests", "activity"] },
  {
    name: "Agents",
    links: [
      "agents",
      { name: "MCP Agents", icon: "link", count: 1 },
      "assistant",
      "gateway",
      { name: "Workspace", icon: "show" },
    ],
  },
];

/** Only sign-in without keys is part of the sample. The rest are listed, as in the product. */
export const SETTINGS_LINKS: {
  name: string;
  items: (Unopened & { view?: DashboardView })[];
}[] = [
  { name: "You", items: [{ name: "Account", icon: "person" }] },
  {
    name: "Kettle Studio",
    items: [
      { name: "General", icon: "settings" },
      { name: "Plan and License", icon: "plan" },
    ],
  },
  {
    name: "People",
    items: [
      { name: "Users", icon: "person" },
      { name: "Teams", icon: "people" },
      { name: "Roles", icon: "shield" },
    ],
  },
  {
    name: "Sign-in and security",
    items: [
      { name: "Single Sign-On", icon: "shield" },
      { name: "Keyless Sign-In", icon: "cloud", view: "workloads" },
      { name: "Key Management", icon: "lock" },
      { name: "Features", icon: "features" },
      { name: "Command Line", icon: "cli", count: 1 },
    ],
  },
  {
    name: "Keys and connections",
    items: [
      { name: "Integrations", icon: "integrations" },
      { name: "Organization Secrets", icon: "secrets" },
      { name: "API Keys", icon: "token" },
      { name: "Webhooks", icon: "webhook" },
      { name: "Certificates", icon: "certificate" },
      { name: "GPG Keys", icon: "device" },
      { name: "Log Forwarding", icon: "gateway" },
    ],
  },
];

export const requestsOf = (project?: string) =>
  REQUESTS.filter((request) => !project || request.project === project);
