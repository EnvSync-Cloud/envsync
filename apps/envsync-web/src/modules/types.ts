import type { WhoAmIResponse } from "@envsync-cloud/envsync-ts-sdk";
import type { LucideIcon } from "lucide-react";
import type { ComponentType } from "react";

import type { EffectivePermissions } from "@/api/permissions.api";

export interface WebNavItem {
  id: string;
  name: string;
  href: string;
  icon: LucideIcon;
  requiredPermission?: keyof EffectivePermissions;
}

export interface WebNavGroup {
  label: string;
  items: WebNavItem[];
}

export interface SettingsSection {
  id: string;
  label: string;
  href: string;
  scopeId: string;
}

export interface ProjectSettingsTab {
  id: string;
  label: string;
  href: (appId: string) => string;
  scopeId: string;
}

export interface WebRouteDefinition {
  id: string;
  layout?: "root" | "standalone";
  path?: string;
  index?: boolean;
  loadComponent?: () => Promise<{ default: ComponentType }>;
  redirectTo?: string;
  requiredFeature?: string;
  requiredFlag?: string;
  /** Allow the route when any of these flags is on. Empty closes the route. */
  requiredAnyFlags?: string[];
}

export type ScopeRule = (user: WhoAmIResponse) => boolean;

export interface WebModule {
  name: string;
  requiredFeature?: string;
  routes: WebRouteDefinition[];
  navGroups: WebNavGroup[];
  scopeRules?: Record<string, ScopeRule>;
  settingsSections?: SettingsSection[];
  projectSettingsTabs?: ProjectSettingsTab[];
}
