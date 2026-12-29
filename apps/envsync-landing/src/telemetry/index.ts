import type { AnyRouter } from "@tanstack/react-router";

import { isServiceAllowed } from "@/lib/consent";
import { COOKIE_SERVICES, type CookieServiceId } from "@/content/cookies";
import { getTelemetryConfig } from "./config";
import { initTracing, getTracerProvider } from "./tracing";
import { initMetrics, getMeterProvider } from "./metrics";
import { initLogs, getLoggerProvider } from "./logs";
import { initErrorTracking } from "./error-tracking";
import { initPostHog, stopPostHog } from "./posthog";
import { countRoutes, traceRoutes } from "./route-instrumentation";
import { initSessionReplay, stopSessionReplay } from "./session-replay";

function initMonitoring(): void {
  const config = getTelemetryConfig();
  if (config.disabled) return;

  initTracing(config);
  initMetrics(config);
  initLogs(config);
  initErrorTracking();

  const shutdown = async () => {
    const promises: Promise<void>[] = [];
    const tracerProvider = getTracerProvider();
    const meterProvider = getMeterProvider();
    const loggerProvider = getLoggerProvider();

    if (tracerProvider) promises.push(tracerProvider.forceFlush());
    if (meterProvider) promises.push(meterProvider.forceFlush());
    if (loggerProvider) promises.push(loggerProvider.forceFlush());

    await Promise.allSettled(promises);
  };

  window.addEventListener("beforeunload", () => {
    shutdown();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      shutdown();
    }
  });
}

const SERVICES: Record<CookieServiceId, (router: AnyRouter) => void> = {
  posthog: (router) => {
    initPostHog();
    countRoutes(router);
  },
  hyperdx: initSessionReplay,
  opentelemetry: (router) => {
    initMonitoring();
    traceRoutes(router);
  },
};

/**
 * Starts what the visitor allows, in the order of `COOKIE_SERVICES`. HyperDX has to come before
 * OpenTelemetry. Both want to own tracing on the page, and HyperDX records nothing if it is second.
 */
export function startServices(router: AnyRouter): void {
  for (const { id } of COOKIE_SERVICES) if (isServiceAllowed(id)) SERVICES[id](router);
}

/** Ends what can be ended at once. HyperDX and OpenTelemetry stay hooked in until a reload. */
export function stopServices(): void {
  if (!isServiceAllowed("posthog")) stopPostHog();
  if (!isServiceAllowed("hyperdx")) stopSessionReplay();
}

export { trackAction } from "./session-replay";
