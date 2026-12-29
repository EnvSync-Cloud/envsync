import { lazyRouteComponent } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Projects } from "@/components/dashboard/projects";
import { Requests } from "@/components/dashboard/requests";
import type { DashboardView } from "@/components/dashboard/views";

const tables = () => import("@/components/dashboard/tables");

const Overview = lazyRouteComponent(() => import("@/components/dashboard/overview"), "Overview");
const Recovery = lazyRouteComponent(() => import("@/components/dashboard/recovery"), "Recovery");
const Settings = lazyRouteComponent(() => import("@/components/dashboard/settings"), "Settings");
const Activity = lazyRouteComponent(() => import("@/components/dashboard/activity"), "Activity");
const Assistant = lazyRouteComponent(() => import("@/components/dashboard/assistant"), "Assistant");
const Keys = lazyRouteComponent(tables, "Keys");
const Environments = lazyRouteComponent(tables, "Environments");
const Integrations = lazyRouteComponent(tables, "Integrations");
const Rotation = lazyRouteComponent(tables, "Rotation");
const Passwords = lazyRouteComponent(tables, "Passwords");
const Access = lazyRouteComponent(tables, "Access");
const Agents = lazyRouteComponent(tables, "Agents");
const Gateway = lazyRouteComponent(tables, "Gateway");
const Workloads = lazyRouteComponent(tables, "Workloads");

const LATER = [
  Overview,
  Recovery,
  Settings,
  Activity,
  Assistant,
  Keys,
  Environments,
  Integrations,
  Rotation,
  Passwords,
  Access,
  Agents,
  Gateway,
  Workloads,
];

/** Fetches every screen that isn't here yet. Safe to call again. */
export const loadScreens = async () => {
  await Promise.all(LATER.map((screen) => screen.preload?.()));
};

/** The two screens the homepage opens on come with the dashboard. The rest wait. */
export const SCREENS: Record<DashboardView, ReactNode> = {
  "storefront-overview": <Overview />,
  "storefront-variables": <Keys key="variables" of="variables" />,
  "storefront-secrets": <Keys key="secrets" of="secrets" />,
  "storefront-environments": <Environments />,
  "storefront-integrations": <Integrations />,
  "storefront-rotation": <Rotation />,
  "storefront-dynamic": <Passwords />,
  "storefront-approvals": <Requests key="storefront" project="storefront" />,
  "storefront-recovery": <Recovery />,
  "storefront-access": <Access />,
  "storefront-settings": <Settings />,
  projects: <Projects />,
  requests: <Requests key="all" />,
  activity: <Activity />,
  agents: <Agents />,
  gateway: <Gateway />,
  assistant: <Assistant />,
  workloads: <Workloads />,
};
