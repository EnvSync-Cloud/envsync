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

export interface FeatureFlagDefinition {
  key: string;
  name: string;
  description: string;
  enabled: boolean;
  kind: "boolean" | "multivariate";
  variants: string[];
  default_variant: string | null;
}

export interface AdminFeatureFlagsResponse {
  flags: FeatureFlagDefinition[];
  admin_url: string;
  read_only: true;
  degraded: boolean;
}

/** Flags evaluated for the signed-in organization and user. */
const useFeatureFlags = ({ enabled = true }: { enabled?: boolean } = {}) =>
  useQuery({
    queryKey: [API_KEYS.FEATURE_FLAGS],
    queryFn: () => apiRequest<FeatureFlagsResponse>("/api/feature_flag"),
    enabled,
  });

/** Read-only flag catalogue for the admin page. Carries no key material. */
const useAdminFeatureFlags = ({ enabled = true }: { enabled?: boolean } = {}) =>
  useQuery({
    queryKey: [API_KEYS.FEATURE_FLAGS_ADMIN],
    queryFn: () => apiRequest<AdminFeatureFlagsResponse>("/api/feature_flag/admin"),
    enabled,
  });

export const featureFlags = {
  getFeatureFlags: useFeatureFlags,
  getAdminFeatureFlags: useAdminFeatureFlags,
};
