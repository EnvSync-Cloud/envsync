import { type PublicConfig, telemetryConfig } from "./config";
import { capturePostHogEvent, initPostHog } from "./posthog";
import { redactOAuthCallbackHref, redactOAuthCallbackSearch } from "./redact-url";
import { getTracer, initTracing, getTracerProvider } from "./tracing";
import { initMetrics, getMeterProvider } from "./metrics";
import { initLogs, getLoggerProvider } from "./logs";
import { initErrorTracking } from "./error-tracking";
import { initSessionReplay } from "./session-replay";

let initialized = false;

export function initTelemetry(page: PublicConfig): void {
  if (initialized) return;
  initialized = true;
  initPostHog(page);
  if (page.telemetry.disabled) return;
  const config = telemetryConfig(page);

  // HyperDX must init before custom OTel — it bundles its own
  // WebTracerProvider and rrweb recorder. If we register a provider
  // first, HyperDX's OTel layer fails and the recorder errors with
  // "RUM OTEL Web must be inited before recorder".
  initSessionReplay(config, page);

  // Keep our own browser tracer active even when HyperDX session replay
  // is enabled. HyperDX gives us replay and browser UX tooling, but the
  // explicit OTel provider here guarantees envsync-web service spans and
  // trace propagation for service-map correlation.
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

export function trackPage(to: string, from?: string): void {
  if (from !== undefined) {
    const attributes = {
      "route.from": from,
      "route.to": to,
      "route.search": redactOAuthCallbackSearch(window.location.search),
    };
    getTracer().startSpan("route_change", { attributes }).end();
  }
  capturePostHogEvent("$pageview", {
    $current_url: redactOAuthCallbackHref(window.location.href),
    route_from: from,
    route_to: to,
  });
}

export { identifyUser } from "./session-replay";
