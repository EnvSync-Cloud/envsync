import { useSyncExternalStore } from "react";

import { hostedRuntimeConfig } from "./hosted-runtime-config";
import { runtimeConfig } from "./runtime-config";

const loginAt = (base: string) => `${base.replace(/\/$/, "")}/login`;

export const dashboardLogin = () => loginAt(runtimeConfig.appBaseUrl);

// The page is built before its settings are known, and React keeps a built address as it is.
const prerendered = loginAt(
  hostedRuntimeConfig(import.meta.env)?.appBaseUrl ?? "http://app.lvh.me:8001",
);
const never = () => () => {};

/** The dashboard's sign-in address, for links that are part of the built page. */
export const useDashboardLogin = () =>
  useSyncExternalStore(never, dashboardLogin, () => prerendered);
