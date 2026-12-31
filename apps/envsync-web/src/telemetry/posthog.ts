import posthog from "posthog-js";
import { POSTHOG_BROWSER_INIT, rewritePosthogRequestUrl } from "envsync-analytics";

import { allowsProductAnalytics, readConsentChoice } from "@/components/consent/consent-cookie";
import { splitAddress } from "@/lib/org-address";
import type { PublicConfig } from "./config";
import { redactOAuthCallbackHref } from "./redact-url";

let active = false;
let optedOutThisPage = false;

type PostHogIdentity = {
  userId: string;
  metadata?: { email?: string; name?: string; orgId?: string; org?: string; roleName?: string };
};

/** Latest identify that arrived before this document was allowed to capture. */
let pendingIdentity: PostHogIdentity | null = null;

let page: PublicConfig | null = null;
const projectToken = () => page?.posthog.key ?? "";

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
    $current_url: redactOAuthCallbackHref(location.href),
    route_to: splitAddress(location.pathname).path,
  });
}

function flushPendingIdentity(): void {
  if (!pendingIdentity || !isCapturing()) return;
  const pending = pendingIdentity;
  pendingIdentity = null;
  identifyPostHogUser(pending.userId, pending.metadata);
}

function finishInit(options: { pageview?: boolean } | undefined, wasCapturing: boolean): void {
  flushPendingIdentity();
  // The page that is open at startup is counted by trackPage.
  // Only Accept asks for the page that was open when the visitor consented.
  if (options?.pageview && !wasCapturing && isCapturing()) captureCurrentPageview();
}

export function initPostHog(config: PublicConfig, options?: { pageview?: boolean }): void {
  const wasCapturing = isCapturing();
  page = config;
  const { key, host, disabled } = config.posthog;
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
    edition: __ENTERPRISE__ ? "enterprise" : "oss",
    deployment_mode: config.hosted ? "hosted" : "selfhosted",
    release_version: config.release,
    product: "envsync-web",
  });
  active = true;
  resumeCapturing();
  finishInit(options, wasCapturing);
}

export function optOutPostHog(): void {
  // A document that never called init still has to stop siblings. Their SDK stays
  // active and the pagehide handler calls capture('$pageleave') past this wrapper.
  // That capture re-reads this key.
  optedOutThisPage = true;
  pendingIdentity = null;
  persistCapturingOptOut(projectToken());
  if (!active) return;
  posthog.opt_out_capturing();
}

export function identifyPostHogUser(
  userId: string,
  metadata?: { email?: string; name?: string; orgId?: string; org?: string; roleName?: string },
): void {
  // Reject leaves the SDK active for this page. Identity and group reload feature flags, so both stay off.
  if (!isCapturing()) {
    if (optedOutThisPage || readConsentChoice() === "reject") pendingIdentity = null;
    else pendingIdentity = { userId, metadata };
    return;
  }
  pendingIdentity = null;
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
  if (!isCapturing()) return;
  const cleaned = Object.fromEntries(
    Object.entries(properties).filter(([, value]) => value !== undefined),
  );
  posthog.capture(name, cleaned);
}
