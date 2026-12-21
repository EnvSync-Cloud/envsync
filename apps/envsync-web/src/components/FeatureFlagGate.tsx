import { type ReactNode } from "react";

import { useAuthContext } from "@/contexts/auth";
import { useFeatureFlagSnapshot } from "@/hooks/useFeatureFlag";
import { isFeatureFlagEnabled } from "@/lib/feature-flags";

import { UpgradeEmptyState } from "./UpgradeEmptyState";

export function FeatureFlagGate({
  flag,
  children,
}: {
  flag?: string;
  children: ReactNode;
}) {
  const { user } = useAuthContext();
  const snapshot = useFeatureFlagSnapshot();
  const allowed = isFeatureFlagEnabled(flag, snapshot, user);

  if (allowed) {
    return children;
  }
  return <UpgradeEmptyState feature={flag ?? "feature"} />;
}
