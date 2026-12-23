import { isFeatureFlagEnabled, type FeatureFlagSnapshot } from "./feature-flags";

export type PreferenceSection = {
  id: string;
  requiredFlag?: string;
};

/**
 * Preference page sections and the Flagsmith/entitlement flag each one needs.
 * Add a row here when a new org preference is introduced. The nav item and
 * `/org/preferences` route appear whenever at least one row is available.
 */
export const PREFERENCE_SECTIONS = [
  { id: "token-vault", requiredFlag: "agentic_vault" },
  { id: "approval-policy", requiredFlag: "agentic_vault" },
] as const satisfies readonly PreferenceSection[];

export type PreferenceSectionId = (typeof PREFERENCE_SECTIONS)[number]["id"];

type FlagUser = { features?: readonly string[] } | null | undefined;

export function availablePreferenceSections(
  user: FlagUser,
  flags?: FeatureFlagSnapshot | null,
  catalog: readonly PreferenceSection[] = PREFERENCE_SECTIONS,
): PreferenceSection[] {
  return catalog.filter((section) => {
    if (!section.requiredFlag) return true;
    return isFeatureFlagEnabled(section.requiredFlag, flags, user);
  });
}

export function hasAvailablePreferenceSections(
  user: FlagUser,
  flags?: FeatureFlagSnapshot | null,
  catalog: readonly PreferenceSection[] = PREFERENCE_SECTIONS,
): boolean {
  return availablePreferenceSections(user, flags, catalog).length > 0;
}

/**
 * Flags used to gate the Preferences route.
 * `undefined` — at least one section has no flag, so the page stays reachable.
 * `[]` — the catalog is empty, so the page stays closed.
 */
export function preferenceRouteAnyFlags(
  catalog: readonly PreferenceSection[] = PREFERENCE_SECTIONS,
): string[] | undefined {
  if (catalog.length === 0) return [];
  if (catalog.some((section) => !section.requiredFlag)) return undefined;
  const flags: string[] = [];
  for (const section of catalog) {
    if (section.requiredFlag && !flags.includes(section.requiredFlag)) {
      flags.push(section.requiredFlag);
    }
  }
  return flags;
}
