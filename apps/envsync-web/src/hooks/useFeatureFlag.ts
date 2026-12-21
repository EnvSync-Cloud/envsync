import { featureFlags } from "@/api/feature-flags.api";
import { useAuthContext } from "@/contexts/auth";
import { isFeatureFlagEnabled, type FeatureFlagSnapshot } from "@/lib/feature-flags";

export function useFeatureFlagSnapshot(): FeatureFlagSnapshot | undefined {
  const { user } = useAuthContext();
  const { data, isError } = featureFlags.getFeatureFlags({ enabled: Boolean(user) });
  if (!user || isError) return { flags: {}, degraded: true };
  return data;
}

export function useFeatureFlag(flag: string | undefined): boolean {
  const { user } = useAuthContext();
  const snapshot = useFeatureFlagSnapshot();
  return isFeatureFlagEnabled(flag, snapshot, user);
}
