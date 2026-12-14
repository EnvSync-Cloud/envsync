import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { API_KEYS } from "@/constants";
import type { ProductTourState } from "@/lib/product-tour";

import { apiRequest } from "./base";

export const productTourApi = {
  state: () => apiRequest<ProductTourState>("/api/product_tour"),
  recordEvent: (event: "started" | "completed" | "skipped" | "dismissed") =>
    apiRequest<ProductTourState>("/api/product_tour/event", {
      method: "POST",
      body: JSON.stringify({ event }),
    }),
};

export function useProductTourState(
  options: { enabled?: boolean } = {},
): UseQueryResult<ProductTourState> {
  return useQuery({
    queryKey: [API_KEYS.PRODUCT_TOUR],
    queryFn: productTourApi.state,
    enabled: options.enabled ?? true,
    refetchOnWindowFocus: false,
    staleTime: 60 * 1000,
  });
}
