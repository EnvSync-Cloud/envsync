import posthog from "posthog-js";
import { POSTHOG_BROWSER_INIT, rewritePosthogRequestUrl } from "envsync-analytics";

import { allowsProductAnalytics } from "@/components/consent/consent-cookie";
import { runtimeConfig } from "@/utils/runtime-config";

let active = false;
let optedOutThisPage = false;

function projectToken(): string {
  return (
    runtimeConfig.posthogKey ||
    import.meta.env.VITE_POSTHOG_KEY ||
    import.meta.env.VITE_POSTHOG_PROJECT_TOKEN ||
    ""
  );
}

/**
 * posthog-js stores an explicit denial as JSON 0 at `__ph_opt_in_out_<token>`
 * in localStorage. `is_capturing()` reads that key on every `capture()`, including
 * `$pageleave` from the SDK pagehide handler. Other documents on this origin share it.
 */
function persistCapturingOptOut(token: string): void {
  if (!token || typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(`__ph_opt_in_out_${token}`, JSON.stringify(0));
  } catch {
    // Private mode and blocked storage throw. The consent cookie still skips init.
  }
}

function isCapturing(): boolean {
  if (!active || optedOutThisPage || !allowsProductAnalytics()) return false;
  return !posthog.has_opted_out_capturing();
}

/** posthog-js keeps an explicit opt-out in localStorage. init() reloads it and does not clear it. */
function resumeCapturing(): void {
  if (!optedOutThisPage && !posthog.has_opted_out_capturing()) return;
  posthog.opt_in_capturing();
  optedOutThisPage = false;
}

function captureCurrentPageview(): void {
  const location = globalThis.window?.location;
  if (!location?.href || location.pathname == null) return;
  capturePostHogEvent("$pageview", {
    $current_url: location.href,
    route_to: location.pathname,
  });
}

function finishInit(options: { pageview?: boolean } | undefined, wasCapturing: boolean): void {
  // Startup initTelemetry runs before RouteChangeTracker and leaves capture_pageview off.
  // Only Accept asks for the page that was open when the visitor consented.
  if (options?.pageview && !wasCapturing && isCapturing()) captureCurrentPageview();
}

export function initPostHog(options?: { pageview?: boolean }): void {
  const wasCapturing = isCapturing();
  const key = projectToken();
  const host = runtimeConfig.posthogHost || import.meta.env.VITE_POSTHOG_HOST || "https://t.envsync.cloud/ph";
  const disabled = runtimeConfig.posthogDisabled ?? import.meta.env.VITE_POSTHOG_DISABLED === "true";
  if (!key || disabled) return;
  // Absent, reject, and any other value skip product analytics. Accept calls the existing init.
  if (!allowsProductAnalytics()) return;
  if (active) {
    resumeCapturing();
    finishInit(options, wasCapturing);
    return;
  }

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
  resumeCapturing();
  finishInit(options, wasCapturing);
}

export function isPostHogActive(): boolean {
  return active;
}

export function optOutPostHog(): void {
  // A document that never called init still has to stop siblings. Their SDK stays
  // active and the pagehide handler calls capture('$pageleave') past this wrapper.
  // That capture re-reads this key.
  optedOutThisPage = true;
  persistCapturingOptOut(projectToken());
  if (!active) return;
  posthog.opt_out_capturing();
}

export function resetPostHogForTests(): void {
  active = false;
  optedOutThisPage = false;
}

export function capturePostHogEvent(name: string, properties: Record<string, string | number | boolean | null | undefined> = {}): void {
  if (!isCapturing()) return;
  const cleaned = Object.fromEntries(
    Object.entries(properties).filter(([, value]) => value !== undefined),
  );
  posthog.capture(name, cleaned);
}
