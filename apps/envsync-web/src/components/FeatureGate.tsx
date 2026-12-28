import { useEffect, type ReactNode } from "react";

import { useAuthContext } from "@/contexts/auth";
import { useFeatureFlagSnapshot } from "@/hooks/useFeatureFlag";
import { isGatedRouteAllowed } from "@/lib/feature-flags";
import { trackAction } from "@/telemetry";

import { UpgradeEmptyState } from "./UpgradeEmptyState";

export function FeatureGate({
  feature,
  flag,
  children,
}: {
  feature?: string;
  flag?: string;
  children: ReactNode;
}) {
  const { user } = useAuthContext();
  const snapshot = useFeatureFlagSnapshot();
  const allowed = isGatedRouteAllowed({ feature, flag, user, flags: snapshot });

  useEffect(() => {
    if ((!feature && !flag) || allowed) return;
    trackAction("upgrade_gate_viewed", { feature: flag ?? feature });
  }, [allowed, feature, flag]);

  if (allowed) {
    return children;
  }
  return <UpgradeEmptyState feature={flag ?? feature!} />;
}
