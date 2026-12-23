import { isFeatureFlagEnabled, type FeatureFlagSnapshot } from "./feature-flags";
import { hasAvailablePreferenceSections } from "./preference-sections";
import type { WebNavItem } from "@/modules/types";

type NavFlagUser = {
  features?: readonly string[];
  role?: { is_admin?: boolean; is_master?: boolean };
} | null | undefined;

function isOrgAdmin(user: NavFlagUser): boolean {
  return Boolean(user?.role?.is_admin || user?.role?.is_master);
}

/**
 * Live Flagsmith snapshot for nav items whose `scopeRules` only see whoami.
 * Missing user keeps `allowedScopes` as the only gate (tests and unauthenticated shell).
 */
export function isNavItemAllowedBySnapshot(
  itemId: string,
  user: NavFlagUser,
  flags: FeatureFlagSnapshot | null | undefined,
): boolean {
  if (!user) return true;
  if (itemId === "byok-agent") {
    return isFeatureFlagEnabled("agent_chat", flags, user);
  }
  if (itemId === "preferences") {
    return isOrgAdmin(user) && hasAvailablePreferenceSections(user, flags);
  }
  if (itemId === "agent-vault") {
    return isOrgAdmin(user) && isFeatureFlagEnabled("agentic_vault", flags, user);
  }
  return true;
}

export function filterNavItemsByLiveFlags<T extends Pick<WebNavItem, "id">>(
  items: T[],
  user: NavFlagUser,
  flags: FeatureFlagSnapshot | null | undefined,
): T[] {
  return items.filter((item) => isNavItemAllowedBySnapshot(item.id, user, flags));
}
