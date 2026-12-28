import { hasEntitledFeature, isEntitlementFlag } from "./entitlements";

export type FeatureFlagEvaluation = {
  enabled: boolean;
  variant?: string | null;
  defaulted?: boolean;
};

export type FeatureFlagSnapshot = {
  flags: Record<string, FeatureFlagEvaluation>;
  degraded: boolean;
};

/**
 * Dashboard Flagsmith gating, aligned with API `flagGuard`.
 *
 * Live explicit off hides the surface. Live on for SKU flags still requires
 * the same-key whoami entitlement. When Flagsmith is unconfigured, the
 * catalogue is degraded, or the key is missing/defaulted, SKU flags fall back
 * to whoami entitlements so local/dev without Flagsmith keeps working.
 */
export function isFeatureFlagEnabled(
  flag: string | undefined,
  snapshot: FeatureFlagSnapshot | null | undefined,
  user: { features?: readonly string[] } | null | undefined,
): boolean {
  if (!flag) return true;
  const evaluation = snapshot?.flags[flag];
  if (!snapshot || snapshot.degraded || !evaluation || evaluation.defaulted) {
    return hasEntitledFeature(user, flag);
  }
  if (evaluation.enabled !== true) return false;
  if (!isEntitlementFlag(flag)) return true;
  return hasEntitledFeature(user, flag);
}

export function isGatedRouteAllowed(input: {
  feature?: string;
  flag?: string;
  anyFlags?: string[];
  user: { features?: readonly string[] } | null | undefined;
  flags?: FeatureFlagSnapshot | null;
}): boolean {
  if (input.feature && !hasEntitledFeature(input.user, input.feature)) return false;
  if (input.flag && !isFeatureFlagEnabled(input.flag, input.flags, input.user)) return false;
  if (input.anyFlags !== undefined) {
    if (input.anyFlags.length === 0) return false;
    if (!input.anyFlags.some((flag) => isFeatureFlagEnabled(flag, input.flags, input.user))) {
      return false;
    }
  }
  return true;
}
