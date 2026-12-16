import { useQuery } from "@tanstack/react-query";

import { API_KEYS } from "@/constants";

import { apiRequest } from "./base";

export interface FeatureFlagEvaluation {
  enabled: boolean;
  variant: string | null;
  defaulted: boolean;
}

export interface FeatureFlagsResponse {
  flags: Record<string, FeatureFlagEvaluation>;
  degraded: boolean;
  evaluated_for: {
    org_id: string;
    user_id: string;
  };
}

/** Flags resolved for the signed-in organization. The session org is the only evaluation key. */
const useFeatureFlags = ({ enabled = true }: { enabled?: boolean } = {}) =>
  useQuery({
    queryKey: [API_KEYS.FEATURE_FLAGS],
    queryFn: () => apiRequest<FeatureFlagsResponse>("/api/feature_flag"),
    enabled,
  });

export const featureFlags = {
  getFeatureFlags: useFeatureFlags,
};
