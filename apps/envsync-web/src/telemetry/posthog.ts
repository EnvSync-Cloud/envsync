import posthog from "posthog-js";
import { POSTHOG_BROWSER_INIT, rewritePosthogRequestUrl } from "envsync-analytics";

import { allowsProductAnalytics } from "@/components/consent/consent-cookie";
import { runtimeConfig } from "@/utils/runtime-config";

let active = false;
let optedOutThisPage = false;

/** posthog-js keeps an explicit opt-out in localStorage. init() reloads it and does not clear it. */
function resumeCapturing(): void {
  if (!optedOutThisPage && !posthog.has_opted_out_capturing()) return;
  posthog.opt_in_capturing();
  optedOutThisPage = false;
}

export function initPostHog(): void {
  const key =
    runtimeConfig.posthogKey ||
    import.meta.env.VITE_POSTHOG_KEY ||
    import.meta.env.VITE_POSTHOG_PROJECT_TOKEN;
  const host = runtimeConfig.posthogHost || import.meta.env.VITE_POSTHOG_HOST || "https://t.envsync.cloud/ph";
  const disabled = runtimeConfig.posthogDisabled ?? import.meta.env.VITE_POSTHOG_DISABLED === "true";
  if (!key || disabled) return;
  // Absent, reject, and any other value skip product analytics. Accept calls the existing init.
  if (!allowsProductAnalytics()) return;
  if (active) {
    resumeCapturing();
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
    edition: runtimeConfig.edition,
    deployment_mode: runtimeConfig.deploymentMode ?? "unknown",
    release_version: runtimeConfig.releaseVersion || "unknown",
    product: "envsync-web",
  });
  active = true;
  resumeCapturing();
}

export function isPostHogActive(): boolean {
  return active;
}

export function optOutPostHog(): void {
  if (!active) return;
  posthog.opt_out_capturing();
  optedOutThisPage = true;
}

export function resetPostHogForTests(): void {
  active = false;
  optedOutThisPage = false;
}

export function identifyPostHogUser(
  userId: string,
  metadata?: { email?: string; name?: string; orgId?: string; org?: string; roleName?: string },
): void {
  // Reject leaves the SDK active for this page. Identity and group reload feature flags, so both stay off.
  if (!active || optedOutThisPage || !allowsProductAnalytics()) return;
  posthog.identify(userId, {
    email: metadata?.email,
    name: metadata?.name,
    role_name: metadata?.roleName,
  });
  if (metadata?.orgId) {
    posthog.group("organization", metadata.orgId, {
      name: metadata.org,
    });
  }
}

export function capturePostHogEvent(name: string, properties: Record<string, string | number | boolean | null | undefined> = {}): void {
  if (!active) return;
  const cleaned = Object.fromEntries(
    Object.entries(properties).filter(([, value]) => value !== undefined),
  );
  posthog.capture(name, cleaned);
}
