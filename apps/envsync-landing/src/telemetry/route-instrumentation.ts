import type { AnyRouter } from "@tanstack/react-router";

import { capturePostHogEvent } from "./posthog";
import { getTracer } from "./tracing";

/** Both report every change of path. The page that is open at the start is not a change. */
export function countRoutes(router: AnyRouter): void {
  router.subscribe("onResolved", ({ fromLocation, toLocation, pathChanged }) => {
    if (!fromLocation || !pathChanged) return;
    capturePostHogEvent("$pageview", {
      $current_url: window.location.href,
      route_from: fromLocation.pathname,
      route_to: toLocation.pathname,
    });
  });
}

export function traceRoutes(router: AnyRouter): void {
  router.subscribe("onResolved", ({ fromLocation, toLocation, pathChanged }) => {
    if (!fromLocation || !pathChanged) return;
    getTracer()
      .startSpan("route_change", {
        attributes: {
          "route.from": fromLocation.pathname,
          "route.to": toLocation.pathname,
          "route.search": toLocation.searchStr,
        },
      })
      .end();
  });
}
