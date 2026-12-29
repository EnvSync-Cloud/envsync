import posthog from "posthog-js";
import { POSTHOG_BROWSER_INIT, rewritePosthogRequestUrl } from "envsync-analytics";

import { isServiceAllowed } from "@/lib/consent";
import { runtimeConfig } from "@/lib/runtime-config";

let active = false;

function projectToken(): string {
  return (
    runtimeConfig.posthogKey ||
    import.meta.env.VITE_POSTHOG_KEY ||
    import.meta.env.VITE_POSTHOG_PROJECT_TOKEN ||
    ""
  );
}

const isCapturing = () =>
  active && isServiceAllowed("posthog") && !posthog.has_opted_out_capturing();

/** Starts PostHog and counts the page that is open now. */
export function initPostHog(): void {
  const key = projectToken();
  const host =
    runtimeConfig.posthogHost || import.meta.env.VITE_POSTHOG_HOST || "https://t.envsync.cloud/ph";
  const disabled =
    runtimeConfig.posthogDisabled ?? import.meta.env.VITE_POSTHOG_DISABLED === "true";
  if (!key || disabled || active || !isServiceAllowed("posthog")) return;

  posthog.init(key, {
    api_host: host,
    ui_host: import.meta.env.VITE_POSTHOG_UI_HOST || "https://eu.posthog.com",
    rewriteRequestPath: rewritePosthogRequestUrl,
    ...POSTHOG_BROWSER_INIT,
    disable_session_recording: true,
  });
  posthog.register({
    release_version: runtimeConfig.releaseVersion || "unknown",
    product: "envsync-landing",
  });
  active = true;
  // PostHog remembers an earlier no in localStorage, and init() does not clear it.
  if (posthog.has_opted_out_capturing()) posthog.opt_in_capturing();
  capturePostHogEvent("$pageview", {
    $current_url: window.location.href,
    route_to: window.location.pathname,
  });
}

/**
 * Its own pagehide handler sends an event without asking us, so PostHog has to be told.
 * Turning persistence off deletes its cookie and its stored ids.
 */
export function stopPostHog(): void {
  if (!active) return;
  active = false;
  posthog.opt_out_capturing();
  posthog.set_config({ disable_persistence: true });
}

export function capturePostHogEvent(
  name: string,
  properties: Record<string, string | number | boolean | null | undefined> = {},
): void {
  if (!isCapturing()) return;
  const cleaned = Object.fromEntries(
    Object.entries(properties).filter(([, value]) => value !== undefined),
  );
  posthog.capture(name, cleaned);
}
