import { createRouter } from "@tanstack/react-router";
import type { ComponentType } from "react";

import { PageError, PageMissing, PagePending } from "@/components/ui/route-states";
import { addressRewrite } from "@/lib/org-address";

import { routeTree } from "./routeTree.gen";

export function getRouter() {
  return createRouter({
    routeTree,
    rewrite: addressRewrite(),
    scrollRestoration: true,
    defaultPendingMs: 300,
    defaultPendingComponent: PagePending,
    defaultErrorComponent: PageError,
    defaultNotFoundComponent: PageMissing,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
  interface StaticDataRouteOption {
    /** Shown while the page loads, and when it can't. */
    title?: string;
    /** The note under the title, where it doesn't depend on the data. */
    note?: string;
    /** The page's tabs, search and filters while its data is on its way. */
    waiting?: ComponentType;
  }
}
