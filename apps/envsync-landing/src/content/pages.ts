import { PRODUCT_IDS } from "./products";
import { USE_CASE_IDS } from "./use-cases";

/** Every page the build writes to a file. A page missing here only exists in the dev server. */
export const PAGE_PATHS = [
  "/",
  "/pricing",
  ...PRODUCT_IDS.map((id) => `/products/${id}`),
  ...USE_CASE_IDS.map((id) => `/use-cases/${id}`),
  "/about",
  "/trust",
  "/onboarding",
  "/onboard",
  "/404",
];

/** Built like the rest, but kept out of the sitemap and of search. */
export const HIDDEN_PATHS = ["/onboard", "/404"];
